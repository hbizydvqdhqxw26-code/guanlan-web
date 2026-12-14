package main

import (
	"cmp"
	"fmt"

	"slices"
	"sort"

	"time"
)

type poolRow struct {
	HasOpens, HasFund, HasTurn, NoPct bool
	C, N, Reason                      string
	Lbc, Ylbc, Fbt, Lbt, Zbc          int
	Fund, Hs, Zdp                     float64
}
type poolSet struct {
	Rows                               map[string][]poolRow
	Reasons, Names                     map[string]string
	ReasonError, PoolError, PriorError string
	decided                            map[string]bool
	Missing                            []string
	Estimated                          bool
}

const poolFields = "trade_date,ts_code,name,pct_chg,turnover_ratio,fd_amount,first_time,last_time,open_times,limit_times,limit"

func limitList(day string) (map[string][]poolRow, error) {
	return memo("limits"+day, postTTL(day, 30*time.Minute), func() (map[string][]poolRow, error) {
		v, e := ts("limit_list_d", params{"trade_date": day}, poolFields, ttl(day))
		if e != nil {
			return nil, e
		}
		rows := map[string][]poolRow{"zt": {}, "dt": {}, "zb": {}}
		counts := map[string]int{}
		for _, row := range v.Items {
			if len(row) == 11 && row[0] == day {
				counts[str(row[1])]++
			}
		}
		skipped := 0
		types := map[string]string{"U": "zt", "D": "dt", "Z": "zb"}
		for _, r := range v.Items {
			if len(r) != 11 {
				skipped++
				continue
			}
			code := str(r[1])
			k := types[str(r[10])]
			if r[0] != day || !aShare(code) || k == "" || counts[code] != 1 {
				skipped++
				continue
			}
			x := poolRow{NoPct: true, C: code[:6], N: str(r[2]), Hs: num(r[4]), Fund: num(r[5]), Fbt: int(number(fmt.Sprint(r[6]))), Lbt: int(number(fmt.Sprint(r[7]))), Zbc: int(num(r[8]))}
			x.HasOpens, x.HasFund, x.HasTurn = r[8] != nil, r[5] != nil, r[4] != nil
			if k == "zt" {
				x.Lbc = int(num(r[9]))
			}
			rows[k] = append(rows[k], x)
		}
		if len(v.Items) == skipped {
			return nil, fmt.Errorf("%s 暂无可用正式池记录", day)
		}
		if skipped > 0 || v.Has_more {
			for k, list := range rows {
				if len(list) == 0 {
					delete(rows, k)
				}
			}
			if v.Has_more {
				return rows, fmt.Errorf("正式池记录不全")
			}
			return rows, fmt.Errorf("正式池跳过 %d 条异常记录", skipped)
		}
		return rows, nil
	})
}
func pools(day string) poolSet {
	v, _ := memo("pools"+day, postTTL(day, 20*time.Minute), func() (poolSet, error) {
		p := poolSet{Rows: map[string][]poolRow{}, Names: map[string]string{}, Reasons: map[string]string{}}
		days, _ := calendar()
		var current, previous map[string][]poolRow
		var raw, reasons table
		var u *universe
		var err error
		parallel(func() {
			var poolErr error
			current, poolErr = limitList(day)
			if poolErr != nil && current != nil {
				p.PoolError = poolErr.Error()
			}
		}, func() {
			i := slices.Index(days, day)
			if i >= 0 && i+1 < len(days) {
				var priorErr error
				previous, priorErr = limitList(days[i+1])
				if priorErr != nil && previous != nil {
					p.PriorError = priorErr.Error()
				}
			}
		}, func() { u = dailyUniverse(day); raw, _, _ = u.observeDaily() }, func() {
			reasons, err = ts("limit_list_ths", params{"trade_date": day, "limit_type": "涨停池"}, "trade_date,ts_code,lu_desc", ttl(day))
		})
		if err != nil {
			reasons = table{}
			p.ReasonError = err.Error()
		}
		for _, r := range reasons.Items {
			if r[0] == day && validCode.MatchString(str(r[1])) {
				p.Reasons[str(r[1])[:6]] = str(r[2])
			}
		}
		for k, list := range current {
			p.Rows[k] = slices.Clone(list)
			for i, r := range list {
				p.Names[full(r.C)] = r.N
				if k == "zt" {
					p.Rows[k][i].Reason = p.Reasons[r.C]
				}
			}
		}

		changes := map[string]float64{}
		for _, r := range raw.Items {
			code := str(r[0])
			if ref, _ := reference(r[6], false, u.refs[code]); ref > 0 {
				changes[code] = pct(num(r[5]), ref)
			}
		}
		for _, list := range p.Rows {
			for i, r := range list {
				change, ok := changes[full(r.C)]
				list[i].Zdp, list[i].NoPct = change, !ok
			}
		}
		attachPrior(&p, previous["zt"], changes)
		markMissing(&p)
		return p, nil
	})
	return v
}
func attachPrior(p *poolSet, prev []poolRow, pct map[string]float64) {
	if prev == nil {
		return
	}

	p.Rows["yzt"] = []poolRow{}
	for _, r := range prev {
		change, ok := pct[full(r.C)]
		p.Rows["yzt"] = append(p.Rows["yzt"], poolRow{NoPct: !ok, C: r.C, N: r.N, Ylbc: r.Lbc, Zdp: change, Fbt: r.Fbt})
	}
}
func markMissing(p *poolSet) {
	for _, k := range []string{"zt", "zb", "dt", "yzt"} {
		if p.Rows[k] == nil {
			p.Missing = append(p.Missing, k)
		}
	}
}
func clockLabel(n int) string {
	if n == 0 {
		return ""
	}
	return fmt.Sprintf("%02d:%02d", n/10000, n%10000/100)
}
func sentimentSummary(day string) obj {
	v, _ := memo("summary"+day, postTTL(day, 15*time.Minute), func() (obj, error) { return sentiment(day), nil })
	return v
}
func sentiment(day string) obj {
	builds.Add(1)
	return poolSummary(day, pools(day))
}
func poolSummary(day string, p poolSet) obj {
	out := obj{"date": day, "source": "Tushare 涨跌停池 · 同花顺涨停原因 · 昨板取前日名单，溢价取可比样本", "missing": p.Missing, "reasonError": p.ReasonError}
	if p.PriorError != "" {
		out["sampleOnly"], out["priorError"] = true, p.PriorError
	}
	if p.PoolError != "" {
		out["sampleOnly"], out["poolError"] = true, p.PoolError
	}
	var top, multi int
	var groups = map[int][]string{}
	for k, rs := range p.Rows {
		list := []obj{}
		for _, r := range rs {
			level := max(r.Lbc, r.Ylbc)
			if k == "zt" && level > 0 {
				top = max(top, level)
				if level > 1 {
					multi++
				}
				groups[level] = append(groups[level], r.N)
			}
			row := obj{"code": full(r.C), "name": r.N, "pct": r.Zdp, "level": level}
			if r.NoPct {
				delete(row, "pct")
			}
			if !p.Estimated && k != "yzt" {
				row["first"], row["last"], row["reason"] = clockLabel(r.Fbt), clockLabel(r.Lbt), r.Reason
				if r.HasTurn {
					row["turn"] = r.Hs
				}
				if r.HasFund {
					row["fund"] = r.Fund
				}
				if r.HasOpens {
					row["opens"] = r.Zbc
				}
			} else if k == "yzt" {
				row["first"] = clockLabel(r.Fbt)
			}
			list = append(list, row)
		}
		sort.SliceStable(list, func(i, j int) bool { return list[i]["level"].(int) > list[j]["level"].(int) })
		out[k] = list
		out[k+"Count"] = len(rs)
	}
	if r, ok := p.Rows["zt"]; ok {
		out["height"] = top
		out["multi"] = multi
		out["firstCount"] = len(groups[1])
		out["groups"] = groups
		if zb, ok := p.Rows["zb"]; ok && len(r)+len(zb) > 0 {
			out["seal"] = round(100*float64(len(r))/float64(len(r)+len(zb)), 2)
		}
	}
	deriveFeedback(out, p)
	if rows := p.Rows["zt"]; len(rows) > 0 {
		known := 0
		for _, r := range rows {
			if r.Lbc > 0 {
				known++
			}
		}
		if known < len(rows) || p.PoolError != "" {
			out["heightCount"] = known
			if known > 0 {
				out["knownHeight"] = top
			}
			delete(out, "height")
			for _, rung := range out["rungs"].([]obj) {
				rung["broken"] = false
			}
		}
	}
	for _, key := range []string{"zt", "yzt"} {
		rows, _ := out[key].([]obj)
		for _, row := range rows {
			if row["level"] == 0 {
				delete(row, "level")
			}
		}
	}
	if p.Rows["zt"] != nil && p.Rows["zb"] != nil && !p.Estimated {
		out["timing"] = touchTiming(out)
	}
	if p.Estimated {
		if v := out["seal"]; v != nil {
			out["atLimitPct"] = v
			delete(out, "seal")
		}
		out["source"] = "Tushare rt_k × stk_limit · 非 ST 有效限价样本 · 触板未封按最高价推算"
	}
	return out
}

// Retrospective distribution, never an intraday stock count.
func touchTiming(s obj) []obj {
	ends := []string{"09:35", "10:00", "10:30", "11:31", "14:00", "15:01"}
	names := []string{"开盘–09:35", "09:35–10:00", "10:00–10:30", "10:30–午休", "午后–14:00", "14:00–收盘", "时间未知"}
	result := make([]obj, len(names))
	for i, name := range names {
		result[i] = obj{"label": name, "zt": []obj{}, "zb": []obj{}}
	}
	for _, k := range []string{"zt", "zb"} {
		for _, r := range s[k].([]obj) {
			t := str(r["first"])
			i := len(ends)
			if t != "" {
				for j, end := range ends {
					if t < end {
						i = j
						break
					}
				}
			}
			result[i][k] = append(result[i][k].([]obj), r)
		}
	}
	for i, g := range result {
		a, b := len(g["zt"].([]obj)), len(g["zb"].([]obj))
		g["ztCount"], g["zbCount"], g["total"] = a, b, a+b
		if a+b > 0 {
			g["seal"] = round(100*float64(a)/float64(a+b), 2)
		}
		if i == len(ends) && a+b == 0 {
			return result[:i]
		}
	}
	return result
}
func lhb(day, code string) (obj, error) {
	return memo("lhb"+day+code, 30*time.Minute, func() (obj, error) {
		result := obj{"date": day, "source": "Tushare top_list / top_inst"}
		if code == "" {
			t, e := ts("top_list", params{"trade_date": day}, "trade_date,ts_code,name,pct_change,l_sell,l_buy,net_amount,reason", ttl(day))
			if e != nil {
				return nil, e
			}
			rows := []obj{}
			for _, r := range t.Items {
				if r[0] != day {
					return nil, fmt.Errorf("上榜日不匹配")
				}
				rows = append(rows, obj{"code": r[1], "name": r[2], "pct": r[3], "sell": r[4], "buy": r[5], "net": r[6], "reason": r[7]})
			}
			slices.SortStableFunc(rows, func(a, b obj) int { return cmp.Compare(num(b["net"]), num(a["net"])) })
			seen := map[string]bool{}
			result["list"] = slices.DeleteFunc(rows, func(r obj) bool { c := str(r["code"]); dup := seen[c]; seen[c] = true; return dup })
		} else {
			t, e := ts("top_inst", params{"trade_date": day, "ts_code": code}, "trade_date,ts_code,exalter,buy,sell,net_buy,side,reason", ttl(day))
			if e != nil {
				return nil, e
			}
			for side, field := range map[string]string{"BUY": "buy", "SELL": "sell"} {
				rows := []obj{}
				for _, r := range t.Items {
					if r[0] != day || r[1] != code {
						return nil, fmt.Errorf("席位日期或代码不匹配")
					}
					if side == "BUY" && r[6] == "0" || side == "SELL" && r[6] == "1" {
						rows = append(rows, obj{"name": r[2], "buy": r[3], "sell": r[4], "net": r[5], "reason": r[7]})
					}
				}
				slices.SortStableFunc(rows, func(a, b obj) int { return cmp.Compare(num(b[field]), num(a[field])) })
				result[side] = rows
			}
		}
		return result, nil
	})
}
