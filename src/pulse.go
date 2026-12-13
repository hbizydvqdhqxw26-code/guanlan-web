package main

import (
	"fmt"
	"maps"
	"math"
	"slices"
	"strings"
	"time"
)

func tradingMinute(m int) bool { return m >= 570 && m <= 690 || m >= 780 && m <= 900 }
func minuteLabel(m int) string { return fmt.Sprintf("%02d:%02d", m/60, m%60) }

const quoteAgeSeconds = 75

func freshTime(day, clock string, at time.Time) bool {
	t, e := time.ParseInLocation(time.DateTime, iso(day)+" "+clock, sh)
	return e == nil && at.Sub(t) >= -5*time.Second && at.Sub(t) <= quoteAgeSeconds*time.Second
}

// The day feed only accepts one instrument. Use it for selected indices
// and individual stocks. Never issue one request per listed stock.
func realtimeMinutes(api, code, day, until string) (table, error) {
	t, e := currentBars(api, code, day, until, "1")
	if e == nil && api == "rt_idx_min" {
		for i, r := range t.Items {
			t.Items[i] = []any{code, r[1], r[5], r[7]}
		}
	}
	return t, e
}
func currentBars(api, code, day, until, freq string) (table, error) {
	p := params{"ts_code": code, "freq": freq + "MIN"}
	fields := "ts_code,freq,time,open,close,high,low,vol,amount"
	t, e := ts(api+"_daily", p, fields, 30*time.Second)
	if e != nil {
		return table{}, e
	}
	result := table{}
	last := ""
	appendBar := func(r []any) error {
		stamp := str(r[2])
		if r[0] != code || len(stamp) != 19 || stamp[:10] != iso(day) || r[1] != freq+"MIN" {
			return fmt.Errorf("当日分钟身份不符")
		}
		k := stamp[11:16]
		if k > until {
			return nil
		}
		last = max(k, last)
		bar := []any{code, stamp, r[3], r[5], r[6], r[4], r[7], r[8]}

		result.Items = append(result.Items, bar)
		return nil
	}
	for _, r := range t.Items {
		if e := appendBar(r); e != nil {
			return table{}, e
		}
	}
	if last < until {
		if tail, e := ts(api, p, fields, 20*time.Second); e == nil && len(tail.Items) == 1 {
			if stamp := str(tail.Items[0][2]); len(stamp) == 19 && stamp[11:16] > last {
				_ = appendBar(tail.Items[0])
			}
		}
	}
	if len(result.Items) == 0 {
		return table{}, fmt.Errorf("暂无当日分钟")
	}
	return result, nil
}

func minuteIndex(code, day, until string, live bool) (map[string]obj, error) {
	age := 10 * time.Minute
	if live {
		age = 30 * time.Second
	}
	return memo(fmt.Sprint("idxmin", code, day, until, live), age, func() (map[string]obj, error) {
		if live {
			if t, e := realtimeMinutes("rt_idx_min", code, day, until); e == nil {
				return indexPoints(t, code, day)
			}
		}
		t, e := ts("idx_mins", params{"ts_code": code, "freq": "1min", "start_date": iso(day) + " 09:00:00", "end_date": iso(day) + " " + until + ":00"}, "ts_code,trade_time,close,amount", ttl(day))
		if e != nil {
			return nil, e
		}
		for _, r := range t.Items {
			if str(r[1]) > iso(day)+" "+until+":00" {
				return nil, fmt.Errorf("指数超出观察时点")
			}
		}
		return indexPoints(t, code, day)
	})
}

// A missing minute makes the cumulative turnover unknown from there onward.
// 09:30 auction is included, 13:00 is not an idx_mins bar.
func indexPoints(t table, code, day string) (map[string]obj, error) {
	rows := map[string]obj{}
	for _, x := range t.Items {
		stamp, e := time.Parse(time.DateTime, str(x[1]))
		if e != nil || stamp.Format("20060102") != day || x[0] != code {
			return nil, fmt.Errorf("指数分时身份不符")
		}
		minute := stamp.Hour()*60 + stamp.Minute()
		if !tradingMinute(minute) || minute == 780 {
			continue
		}
		key := minuteLabel(minute)
		if rows[key] != nil {
			return nil, fmt.Errorf("重复分时 %s", key)
		}
		rows[key] = obj{"close": x[2], "value": x[3]}
	}
	valid := true
	var total float64
	for m := 570; m <= 900; m++ {
		if !tradingMinute(m) || m == 780 {
			continue
		}
		x := rows[minuteLabel(m)]
		n, ok := x["value"].(float64)
		if !ok || n < 0 {
			valid = false
		}
		if valid {
			total += n
			x["amount"] = total
		}
	}
	return rows, nil
}
func pairAmount(a, b obj) any {
	x, ok := a["amount"].(float64)
	y, ok2 := b["amount"].(float64)
	if ok && ok2 {
		return round(x+y, 0)
	}
	return nil
}
func amountChange(cur, prev any) any {
	a, ok := cur.(float64)
	if !ok || num(prev) <= 0 {
		return nil
	}
	return round((a/num(prev)-1)*100, 2)
}
func findIndex(v obj, code string) obj {
	for _, ind := range v["indices"].([]obj) {
		if ind["code"] == code {
			return ind
		}
	}
	return nil
}
func pulse(v obj, idx int, quick bool) (obj, error) {
	day, prev, through := str(v["date"]), str(v["previous"]), str(v["cutoff"])
	live := v["live"] == true
	current := live && day == today()
	code := indices[idx][0]
	out := obj{"date": day, "previous": prev, "cutoff": through, "phase": v["phase"], "stage": v["stage"], "index": code, "live": live, "step": observationStep, "amountSource": "Tushare idx_mins · 沪指 + 深综指累计（不含北交所）"}
	if current {
		out["amountSource"] = "Tushare rt_idx_min_daily 或 idx_mins · 沪指 + 深综指累计"
	}
	var sh0, sz0, sh1, sz1, selected map[string]obj
	var prior float64
	var a processResult
	var err error
	slots := sessionKeys(observationStep, through)
	parallel(func() { sh0, _ = minuteIndex("000001.SH", day, through, current) },
		func() { sz0, _ = minuteIndex("399106.SZ", day, through, current) },
		func() { sh1, _ = minuteIndex("000001.SH", prev, through, false) },
		func() { sz1, _ = minuteIndex("399106.SZ", prev, through, false) },
		func() {
			if idx != 0 {
				selected, _ = minuteIndex(code, day, through, current)
			}
		},
		func() {
			if quick || len(slots) == 0 {
				return
			}
			end := slots[len(slots)-1]
			if current {
				a, err = rebuild(day, prev, end, observationStep, true)
			} else {
				a, err = rebuild(day, prev, end, observationStep, false)
			}
		})
	if idx == 0 {
		selected = sh0
	}
	ind := findIndex(v, code)
	if live {
		prior = num(ind["prev"])
	} else {
		bars, _ := ind["bars"].([]obj)
		for _, r := range bars {
			if r["date"] == prev {
				prior = num(r["close"])
			}
		}
	}
	if err != nil {
		out["unavailable"] = err.Error()
	}
	by := map[string]obj{}
	counts := 0
	for _, x := range a.Rows {
		by[str(x["time"])] = x
		if x["atUp"] != nil {
			counts++
		}
	}
	if current && !quick {
		points, health := readClosed(day, through)
		out["closed"] = health
		for k, v := range points {
			if by[k] == nil {
				by[k] = v
			}
		}
		out["closedCount"] = len(points)
	}
	out["breadth"], out["samples"], out["pools"] = len(by), len(by), counts
	out["source"] = "stk_mins × stk_limit · 含 ST"
	if current {
		out["source"] = "stk_mins 优先，rt_min 仅补闭合末价；两者含 ST，未补累计触板"
	}
	// The last exchange minute and the official close can disagree. Keep both
	// prices inspectable, never substitute a 15:01 tick for a 15:00 bar.
	if !quick && !live && v["replay"] != true && through == "15:00" && a.Through == through && len(a.Last) > 0 {
		if d, e := dayFor(day); e == nil {
			out["differences"], out["closeDetails"] = closeDifferences(day, a.Last, d)
		}
	}
	out["bars"], out["requestedCodes"], out["returnedCodes"], out["batches"], out["missingCodes"] = a.BarCount, a.Requested, a.Returned, a.Batches, a.Missing
	rows := []obj{}
	for _, key := range sessionKeys(1, through) {
		x := obj{"time": key}
		if slices.Contains(slots, key) {
			x["sampleSlot"] = true
		}
		maps.Copy(x, by[key])
		if price := num(selected[key]["close"]); price > 0 && prior > 0 {
			x["indexPct"] = round((price/prior-1)*100, 4)
		}
		x["today"] = pairAmount(sh0[key], sz0[key])
		x["shAmount"], x["szAmount"] = sh0[key]["amount"], sz0[key]["amount"]
		x["yesterday"] = pairAmount(sh1[key], sz1[key])
		if x["today"] != nil {
			x["change"] = amountChange(x["today"], x["yesterday"])
			out["last"] = x
		}
		rows = append(rows, x)
	}
	if amount, ok := v["turnover"].(obj); ok {
		x := maps.Clone(amount)
		key := str(x["time"])
		x["yesterday"] = pairAmount(sh1[key], sz1[key])
		x["change"] = amountChange(x["today"], x["yesterday"])
		out["currentAmount"] = x
	}
	out["rows"] = rows
	return out, nil
}

// Compare source labels only on an ordinary close. The later amount must
// account for the exact gap in cumulative turnover. This does not establish
// the exchange matching time or authorize replacing any minute.
func closeDifferences(day string, last []minutePoint, d *dayData) ([]obj, []obj) {
	var codes []string
	var mismatches []minutePoint
	for _, b := range last {
		i, ok := d.ByCode[b.Code]
		if !ok || b.Close <= 0 || b.Amount <= 0 && !b.MissingAmount || b.Close == d.Rows[i].Close {
			continue
		}
		mismatches = append(mismatches, b)
		if strings.HasSuffix(b.Code, ".BJ") {
			codes = append(codes, b.Code)
		}
	}
	end, next := iso(day)+" 15:00:00", iso(day)+" 15:01:00"
	tails := map[string][][]any{}
	for batch := range slices.Chunk(codes, 1000) {
		p := params{"ts_code": strings.Join(batch, ","), "freq": "1min", "start_date": end, "end_date": next}
		t, err := chartTable("stk_mins", p, "ts_code,trade_time,close,vol,amount", day)
		if err != nil || t.Has_more {
			continue // Leave all unresolved prices visible as warnings.
		}
		for _, r := range t.Items {
			if len(r) == 5 && slices.Contains(batch, str(r[0])) {
				tails[str(r[0])] = append(tails[str(r[0])], r)
			}
		}
	}
	warnings, details := []obj{}, []obj{}
	for _, b := range mismatches {
		q := d.Rows[d.ByCode[b.Code]]
		row := obj{"code": q.Code, "name": q.Name, "close": q.Close, "minuteClose": b.Close, "minuteTime": end}
		if pair := tails[b.Code]; len(pair) == 2 && !b.MissingAmount && b.Amount > 0 {
			x, y := pair[0], pair[1]
			if x[1] == next {
				x, y = y, x
			}
			vol, amount := num(y[3]), num(y[4])
			if x[1] == end && x[2] == b.Close && x[3] == 0.0 && x[4] == 0.0 &&
				y[1] == next && y[2] == q.Close && vol > 0 && amount > 0 &&
				math.Abs(amount-vol*q.Close) < 0.005 && math.Abs(b.Amount+amount-q.Amount) < 0.005 {
				row["nextTime"], row["nextClose"], row["nextVolumeShares"], row["nextAmount"] = next, q.Close, vol, amount
				row["reason"] = "15:00 一分钟零成交，15:01 末价及累计成交额与日线一致"
				details = append(details, row)
				continue
			}
		}
		warnings = append(warnings, row)
	}
	return warnings, details
}

func cycle(v obj, dates []string, idx int) (obj, error) {
	return memo(fmt.Sprint("cycle", v["date"], v["live"], v["replay"], v["at"], v["cutoff"], indices[idx][0]), postTTL(str(v["date"]), 5*time.Minute), func() (obj, error) {
		return buildCycle(v, dates, idx)
	})
}
func buildCycle(v obj, dates []string, idx int) (obj, error) {
	day, prev := str(v["date"]), str(v["previous"])
	live := v["estimated"] == true
	start := slices.Index(dates, prev)
	if start < 0 {
		return nil, fmt.Errorf("缺上一日")
	}
	window := dates[start:min(len(dates), start+10)]
	code := indices[idx][0]
	ix := findIndex(v, code)
	bars, _ := ix["bars"].([]obj)
	if live {
		bars, _ = indexSeries(code, prev)
	}
	prices := map[string]any{day: ix["pct"]}
	for _, x := range bars {
		if str(x["date"]) < day {
			prices[str(x["date"])] = x["pct"]
		}
	}
	hist, e := history(window, "", "")
	if e != nil {
		return nil, e
	}
	m, s := v["market"].(obj), v["emotion"].(obj)
	current := comparisonFields(m)
	// Independent published pools do not depend on the daily stock count.
	for _, k := range []string{"height", "ztCount", "zbCount", "dtCount", "premium", "promotion", "seal", "atLimitPct"} {
		current[k] = s[k]
	}
	if s["sampleOnly"] == true {
		current["emotionSampleOnly"] = true
	}
	rows := []obj{current}
	for _, x := range hist["rows"].([]obj) {
		rows = append(rows, comparisonFields(x))
	}
	if !live {
		if d, e := dayFor(prev); e == nil {
			rows[1]["bins"] = comparisonFields(d.Summary)["bins"]
			deltas := obj{}
			for _, k := range []string{"up", "down", "ztCount", "zbCount", "dtCount", "premium", "promotion", "red", "height"} {
				if rows[1][k] != nil && current[k] != nil {
					deltas[k] = round(numeric(current[k])-numeric(rows[1][k]), 2)
				}
			}
			current["delta"] = deltas
		}
	}
	jobs := []func(){}
	for i, r := range rows {
		d := str(r["date"])
		r["index"] = prices[d]
		if r["index"] != nil && r["median"] != nil && !(i == 0 && live && ix["gap"] == nil) {
			r["gap"] = round(num(r["index"])-num(r["median"]), 2)
			r["opposite"] = num(r["index"])*num(r["median"]) < 0
		}
		if i+1 < len(rows) && !(i == 0 && live) {
			r["amountChange"] = amountChange(r["amount"], rows[i+1]["amount"])
		}
		if i == 0 {
			r["zt"] = s["zt"]
			r["multi"] = s["multi"]
			continue
		}
		jobs = append(jobs, func() {
			p, _ := limitList(d)
			if p["zt"] == nil {
				return
			}
			list := []obj{}
			multi := 0
			for _, x := range p["zt"] {
				if x.Lbc > 1 {
					multi++
				}
				item := obj{"code": full(x.C), "name": x.N, "first": clockLabel(x.Fbt)}
				if x.Lbc > 0 {
					item["level"] = x.Lbc
				}
				if !x.NoPct {
					item["pct"] = x.Zdp
				}
				list = append(list, item)
			}
			r["zt"], r["multi"] = list, multi
		})
	}
	parallel(jobs...)
	pos := obj{}
	for _, k := range []string{"red", "median", "amount", "premium", "promotion", "ztCount", "dtCount"} {
		low, total := 0, 0
		if current[k] == nil || live {
			continue
		}
		for _, r := range rows[1:] {
			if r[k] == nil {
				continue
			}
			total++
			if numeric(r[k]) <= numeric(current[k]) {
				low++
			}
		}
		if total > 0 {
			pos[k] = obj{"below": low, "n": total, "pct": round(float64(low)*100/float64(total), 1)}
		}
	}
	return obj{"date": day, "rows": rows, "positions": pos, "index": code, "live": v["live"], "replay": v["replay"], "estimated": live, "phase": v["phase"], "cutoff": v["cutoff"], "previous": prev}, nil
}
func numeric(v any) float64 {
	if i, ok := v.(int); ok {
		return float64(i)
	}
	return num(v)
}
