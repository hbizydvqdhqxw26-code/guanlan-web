package main

import (
	"cmp"
	"fmt"

	"slices"
	"sort"

	"time"
)

type poolRow struct {
	C, N, Reason             string
	Lbc, Ylbc, Fbt, Lbt, Zbc int
	Fund, Hs, Zdp            float64
}
type poolSet struct {
	Rows           map[string][]poolRow
	Reasons, Names map[string]string
	ReasonError    string
	Missing        []string
}

func limitList(day string) (map[string][]poolRow, error) {
	return memo("limits"+day, 30*time.Minute, func() (map[string][]poolRow, error) {
		v, e := ts("limit_list_d", params{"trade_date": day}, "trade_date,ts_code,name,pct_chg,turnover_ratio,fd_amount,first_time,last_time,open_times,limit_times,limit", ttl(day))
		if e != nil {
			return nil, e
		}
		rows := map[string][]poolRow{"zt": {}, "dt": {}, "zb": {}}
		seen := map[string]bool{}
		types := map[string]string{"U": "zt", "D": "dt", "Z": "zb"}
		for _, r := range v.Items {
			code := str(r[1])
			k := types[str(r[10])]
			if r[0] != day || !validCode.MatchString(code) || k == "" || seen[code] {
				return nil, fmt.Errorf("涨跌停池日期、类别或股票代码异常")
			}
			seen[code] = true
			x := poolRow{C: code[:6], N: str(r[2]), Zdp: num(r[3]), Hs: num(r[4]), Fund: num(r[5]), Fbt: int(number(fmt.Sprint(r[6]))), Lbt: int(number(fmt.Sprint(r[7]))), Zbc: int(num(r[8]))}
			if k == "zt" {
				x.Lbc = int(num(r[9]))
				if x.Lbc < 1 {
					return nil, fmt.Errorf("涨停缺连板数 %s", code)
				}
			}
			rows[k] = append(rows[k], x)
		}
		return rows, nil
	})
}
func dailyData(day string) (table, error) {
	return memo("raw"+day, 2*time.Minute, func() (table, error) { return ts("daily", params{"trade_date": day}, dailyFields, ttl(day)) })
}
func pools(day string) poolSet {
	v, _ := memo("pools"+day, 20*time.Minute, func() (poolSet, error) {
		p := poolSet{Rows: map[string][]poolRow{}, Names: map[string]string{}, Reasons: map[string]string{}}
		days, _ := calendar()
		var current, previous map[string][]poolRow
		var raw, reasons table
		var err error
		parallel(func() { current, _ = limitList(day) }, func() {
			i := slices.Index(days, day)
			if i >= 0 && i+1 < len(days) {
				previous, _ = limitList(days[i+1])
			}
		}, func() { raw, _ = dailyData(day) }, func() {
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
		if prev, ok := previous["zt"]; ok && len(raw.Items) > 0 {
			pct := map[string]float64{}
			for _, r := range raw.Items {
				if r[1] == day && r[7] != nil && num(r[8]) > 0 {
					pct[str(r[0])] = num(r[7])
				}
			}
			p.Rows["yzt"] = []poolRow{}
			for _, r := range prev {
				if change, ok := pct[full(r.C)]; ok {
					p.Rows["yzt"] = append(p.Rows["yzt"], poolRow{C: r.C, N: r.N, Ylbc: r.Lbc, Zdp: change, Fbt: r.Fbt})
				}
			}
		}
		for _, k := range []string{"zt", "zb", "dt", "yzt"} {
			if p.Rows[k] == nil {
				p.Missing = append(p.Missing, k)
			}
		}
		return p, nil
	})
	return v
}
func clockLabel(n int) string {
	if n == 0 {
		return ""
	}
	return fmt.Sprintf("%02d:%02d", n/10000, n%10000/100)
}
func sentimentSummary(day string) obj {
	v, _ := memo("summary"+day, 15*time.Minute, func() (obj, error) { return sentiment(day), nil })
	return v
}
func sentiment(day string) obj {
	builds.Add(1)
	p := pools(day)
	out := obj{"date": day, "source": "Tushare 涨跌停池 · 同花顺涨停原因 · 昨涨停取当日有成交样本", "missing": p.Missing, "reasonError": p.ReasonError}
	var top, multi, advanced int
	var avg float64
	var zt = map[string]int{}
	var groups = map[int][]string{}
	for k, rs := range p.Rows {
		list := []obj{}
		for _, r := range rs {
			level := max(r.Lbc, r.Ylbc)
			if k == "zt" {
				top = max(top, level)
				if level > 1 {
					multi++
				}
				zt[r.C] = level
				groups[level] = append(groups[level], r.N)
			}
			if k == "yzt" {
				avg += r.Zdp
			}
			list = append(list, obj{"code": full(r.C), "name": r.N, "pct": round(r.Zdp, 2), "reason": r.Reason, "level": level, "first": clockLabel(r.Fbt), "last": clockLabel(r.Lbt), "opens": r.Zbc, "fund": r.Fund, "turn": r.Hs})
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
	if prev, ok := p.Rows["yzt"]; ok && len(prev) > 0 {
		for _, r := range prev {
			if zt[r.C] > r.Ylbc {
				advanced++
			}
		}
		out["premium"] = round(avg/float64(len(prev)), 2)
		if p.Rows["zt"] != nil {
			out["advanced"] = advanced
			out["promotion"] = round(100*float64(advanced)/float64(len(prev)), 2)
		}
	}
	return out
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
