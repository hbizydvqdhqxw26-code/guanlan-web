package main

import (
	"fmt"
	"maps"
	"slices"
	"strings"
)

// The web panels and the CLI use the same observation. Additional projections
// are opt-in so ordinary API responses keep their shape and payload.
func boardFor(c string) string {
	switch {
	case strings.HasSuffix(c, ".BJ"):
		return "北交所"
	case strings.HasPrefix(c, "30"):
		return "创业板"
	case strings.HasPrefix(c, "68"):
		return "科创板"
	default:
		return "主板"
	}
}
func splitBreadth(rows []quote) obj {
	type counts struct{ up, flat, down int }
	boards := map[string]*counts{}
	bigUp, bigDown := 0, 0
	for _, q := range rows {
		if q.NoPct {
			continue
		}
		name := boardFor(q.Code)
		if boards[name] == nil {
			boards[name] = &counts{}
		}
		c := boards[name]
		switch {
		case q.Pct > 0:
			c.up++
		case q.Pct < 0:
			c.down++
		default:
			c.flat++
		}
		if q.Pct > 5 {
			bigUp++
		}
		if q.Pct < -5 {
			bigDown++
		}
	}
	list := []obj{}
	for _, name := range []string{"主板", "创业板", "科创板", "北交所"} {
		if a := boards[name]; a != nil {
			list = append(list, obj{"board": name, "up": a.up, "flat": a.flat, "down": a.down, "share": round(100*float64(a.up)/float64(a.up+a.flat+a.down), 2)})
		}
	}
	return obj{"markets": list, "bigUp": bigUp, "bigDown": bigDown}
}

func sentimentDetails(s obj, estimated bool) obj {
	d := obj{}
	if prior, ok := s["yzt"].([]obj); ok {
		red, priced := 0, 0
		risk := []obj{}
		for _, r := range prior {
			if r["pct"] != nil {
				priced++
				if num(r["pct"]) > 0 {
					red++
				}
			}
			if r["outcome"] == "limitDown" {
				risk = append(risk, r)
			}
		}
		if priced > 0 {
			d["redRate"] = round(100*float64(red)/float64(priced), 2)
		}
		if s["outcomes"] != nil {
			d["risk"] = risk
		}
	}
	if estimated {
		return d
	}
	up, ok := s["zt"].([]obj)
	if !ok {
		return d
	}
	unbroken, resealed, unknown := 0, 0, 0
	var king obj
	var buckets [4]int
	hasTimes := true
	for _, x := range up {
		switch {
		case x["opens"] == nil:
			unknown++
		case numeric(x["opens"]) == 0:
			unbroken++
		default:
			resealed++
		}
		if a := num(x["fund"]); a > 0 && (king == nil || a > num(king["fund"])) {
			king = x
		}
		switch t := str(x["first"]); {
		case len(t) < 5:
			hasTimes = false
		case t <= "09:35":
			buckets[0]++
		case t <= "10:30":
			buckets[1]++
		case t <= "13:00":
			buckets[2]++
		default:
			buckets[3]++
		}
	}
	d["sealStructure"] = obj{"known": unbroken + resealed, "open": unbroken, "back": resealed, "unknown": unknown, "broken": s["zbCount"]}
	if hasTimes {
		d["firstSealBuckets"] = buckets
	}
	if king != nil {
		d["sealKing"] = king
	}
	return d
}

func panelMetrics(c obj) obj {
	rows := c["rows"].([]obj)
	cur := rows[0]
	metrics := []obj{}
	for _, pair := range [][2]string{{"up_count", "up"}, {"down_count", "down"}, {"flat_count", "flat"}, {"median_pct", "median"}, {"zt_count", "ztCount"}, {"zb_count", "zbCount"}, {"dt_count", "dtCount"}, {"seal_rate", "seal"}, {"max_board", "height"}, {"sh_index_pct", "index"}} {
		id, k := pair[0], pair[1]
		value := cur[k]
		if k == "seal" && c["estimated"] == true {
			value = cur["atLimitPct"]
		}
		m := obj{"id": id, "value": value, "compare_mode": "prev_close", "prev_date": c["previous"], "prev_status": "unavailable"}
		if len(rows) > 1 && rows[1]["date"] == c["previous"] {
			y := rows[1]
			if y[k] != nil {
				m["prev_status"], m["prev_value"] = "ok", y[k]
			}
			if comparableMetric(cur, k) && !(k == "seal" && c["estimated"] == true) {
				if comparableMetric(y, k) {
					m["delta"] = round(numeric(value)-numeric(y[k]), 4)
				}
				n, below := 0, 0
				var first, last any
				for _, r := range rows[1:] {
					if !comparableMetric(r, k) {
						continue
					}
					if n == 0 {
						last = r["date"]
					}
					first = r["date"]
					n++
					if numeric(r[k]) <= numeric(value) {
						below++
					}
				}
				if n >= 5 {
					m["position"] = obj{"pct": round(float64(below)*100/float64(n), 1), "samples": n, "from": first, "to": last}
				}
			}
		}
		metrics = append(metrics, m)
	}
	return obj{"trade_date": iso(str(c["date"])), "prev_date": iso(str(c["previous"])), "phase": c["phase"], "metrics": metrics, "as_of": c["cutoff"], "units": obj{}}
}

// Request five minute paths once. Today's preclose and historical index bars
// stay in the snapshot. The amount pair is computed by the same pulse path.
func panelTrend(v obj) (obj, error) {
	d, prev, end := str(v["date"]), str(v["previous"]), str(v["cutoff"])
	current := d == today() && v["replay"] != true
	var pair obj
	var pairErr error
	ix := v["indices"].([]obj)
	rows := make([]obj, len(ix))
	jobs := []func(){func() { pair, pairErr = pulse(v, 0, true) }}
	for i, x := range ix {
		jobs = append(jobs, func() {
			c := str(x["code"])
			data, minuteErr := minuteIndex(c, d, end, current)
			pc := indexReference(x, prev)
			ps := []obj{}
			for _, k := range sessionKeys(1, end) {
				r := data[k]
				if num(r["close"]) > 0 || r["value"] != nil {
					pt := obj{"time": k, "price": r["close"], "amount": r["value"]}
					if pc > 0 && num(r["close"]) > 0 {
						pt["pct"] = pct(num(r["close"]), pc)
					}
					ps = append(ps, pt)
				}
			}
			rows[i] = obj{"code": strings.ToLower(c[7:]) + c[:6], "name": x["name"], "date": iso(d), "preclose": pc, "price": x["close"], "change_pct": x["pct"], "points": ps, "provider": "Tushare"}
			if x["source"] != nil {
				rows[i]["provider"] = x["source"]
			}
			if minuteErr != nil {
				rows[i]["minuteError"] = minuteErr.Error()
			}
		})
	}
	parallel(jobs...)
	if pairErr != nil {
		pair = obj{"rows": []obj{}, "error": pairErr.Error()}
	}
	a := obj{"today_date": iso(d), "prev_date": iso(prev), "provider": "沪深指数累计"}
	var ta, ya []obj
	for _, r := range pair["rows"].([]obj) {
		k := str(r["time"])
		ta = append(ta, obj{"time": k, "cum": r["today"], "change": r["change"]})
		ya = append(ya, obj{"time": k, "cum": r["yesterday"]})
		if k == "15:00" {
			a["prev_total"] = r["yesterday"]
		}
	}
	a["today"], a["prev"] = ta, ya
	for _, k := range []string{"error", "shError", "szError", "previousShError", "previousSzError"} {
		if pair[k] != nil {
			a[k] = pair[k]
		}
	}
	if pair["previousTotal"] != nil {
		a["prev_total"] = pair["previousTotal"]
	}
	last, _ := pair["last"].(obj)
	curveEnd := str(last["time"])
	a["curve_end"] = curveEnd
	if latest, ok := pair["currentAmount"].(obj); ok && latest != nil && num(latest["today"]) > 0 && str(latest["time"]) >= curveEnd {
		last = latest
		a["provider"] = latest["source"]
		a["source_time_sh"], a["source_time_sz"] = last["shAt"], last["szAt"]
	}
	if last != nil {
		k := str(last["time"])
		a["today_total"], a["last_time"], a["prev_at_now"], a["diff_pct"] = last["today"], k, last["yesterday"], last["change"]
		if last["yesterday"] != nil {
			a["delta"] = num(last["today"]) - num(last["yesterday"])
		}
		a["today_sh"], a["today_sz"] = last["shAmount"], last["szAmount"]
		if curveEnd != end {
			a["curve_incomplete"] = true
			if k != end {
				a["today_incomplete"] = fmt.Sprintf("累计截至 %s", k)
			}
		}
	} else {
		a["today_incomplete"] = "缺沪深分钟成交"
	}
	return obj{"date": d, "cutoff": end, "indices": rows, "amount": a, "as_of": end, "fetched_at": now().Format("2006-01-02 15:04:05")}, nil
}

func panelCycle(c obj) obj {
	out := maps.Clone(c)
	out["metrics"] = panelMetrics(c)
	rows := slices.Clone(c["rows"].([]obj))
	// The first row shares its cohorts with observe. Older rows carry
	// only actual historical membership for the selected stock's path.
	for i, r := range rows {
		y := obj{}
		for _, k := range []string{"date", "index", "median", "up", "down", "flat", "total", "red", "amountChange", "ztCount", "zbCount", "dtCount", "height", "promotion", "premium", "opposite", "bins", "error", "sampleOnly", "binSample", "binSource"} {
			if r[k] != nil {
				y[k] = r[k]
			}
		}
		if i > 0 {
			y["zt"] = r["zt"]
		}
		rows[i] = y
	}
	out["rows"] = rows
	days := []obj{}
	missing := map[string]string{}
	for _, r := range c["rows"].([]obj) {
		list, ok := r["zt"].([]obj)
		if !ok {
			missing[str(r["date"])] = "涨停池未到"
			continue
		}
		levels := map[int][]obj{}
		high, multi := 0, 0
		for _, x := range list {
			n := int(numeric(x["level"]))
			if n <= 0 {
				continue
			}
			high = max(high, n)
			if n > 1 {
				multi++
			}
			levels[n] = append(levels[n], x)
		}
		steps := []obj{}
		for n := high; n > 0; n-- {
			names, codes := []string{}, []string{}
			for _, m := range levels[n] {
				names = append(names, str(m["name"]))
				codes = append(codes, str(m["code"])[:6])
			}
			steps = append(steps, obj{"boards": n, "count": len(codes), "names": names, "codes": codes})
		}
		days = append(days, obj{"date": r["date"], "steps": steps, "total": len(list), "lian_ban": multi, "max_board": high})
	}
	summary := obj{}
	peak := 0
	for _, d := range days {
		peak = max(peak, d["max_board"].(int))
	}
	if len(days) > 0 && len(missing) == 0 {
		summary["period_max_board"] = peak
		summary["latest_date"], summary["latest_max_board"], summary["latest_total"] = days[0]["date"], days[0]["max_board"], days[0]["total"]
		if len(days) > 1 {
			summary["prev_max_board"], summary["prev_total"] = days[1]["max_board"], days[1]["total"]
			summary["height_delta"] = days[0]["max_board"].(int) - days[1]["max_board"].(int)
		}
	}
	out["ladder"] = obj{"days": days, "errors": missing, "provider": "Tushare", "summary": summary}
	return out
}
