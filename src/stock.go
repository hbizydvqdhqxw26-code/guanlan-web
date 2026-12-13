package main

import (
	"cmp"
	"fmt"
	studies "guanlanweb/studies"
	"maps"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

// The small desk chart and CLI share the chart's legal input and seeds.
// Only the output keys differ. There is no second K-line or indicator engine.
func stock(dates []string, day, code string, p url.Values) (obj, error) {
	period := p.Get("period")
	if period == "" {
		period = "D"
	}
	adj := p.Get("adj")
	if adj == "" {
		adj = "raw"
	}
	if !slices.Contains([]string{"D", "W", "M"}, period) {
		return nil, fmt.Errorf("无效周期")
	}
	args := url.Values{"period": {period}, "adj": {adj}}
	for _, k := range []string{"asof", "until"} {
		if p.Has(k) {
			args.Set(k, p.Get(k))
		}
	}
	c, err := chartPoint(dates, day, code, args)
	if err != nil {
		return nil, err
	}
	data, err := c.series()
	if err != nil {
		return nil, err
	}
	s := data.input
	bars := make([]obj, len(data.bars))
	for i, r := range data.bars {
		b := obj{"date": strings.ReplaceAll(r.Date, "-", ""), "open": r.Open, "high": r.High, "low": r.Low, "close": r.Close, "vol": lineNumber(r.Volume), "amount": lineNumber(r.Amount), "turn": lineNumber(r.Turnover), "unfinished": i == len(data.bars)-1 && c.unfinished(r.Date)}
		if prev := s.PrevClose[i]; prev > 0 {
			b["prev"] = prev
			b["pct"] = round(100*(r.Close/prev-1), 3)
			b["amp"] = round(100*(r.High-r.Low)/prev, 3)
			b["openPct"] = round(100*(r.Open/prev-1), 3)
		}
		if i == 0 && period == "D" && b["prev"] != nil {
			if cat, e := catalog(); e == nil && cat.Names[c.code].Listed == b["date"] {
				b["referenceKind"], b["referencePrice"] = "listingDay", b["prev"]
				delete(b, "prev")
			}
		}
		bars[i] = b
	}
	if err := deskLines(s, bars); err != nil {
		return nil, err
	}
	out := c.metadata(data)
	out["bars"], out["period"], out["adj"], out["asof"], out["note"] = bars, period, adj, bars[len(bars)-1]["date"], data.note
	if p.Get("view") == "" && !c.index && c.anchor == c.day {
		if q := stockQuote(c.day, code); q != nil {
			out["quote"] = q
		}
	}
	return out, nil
}

// Reuse pool enrichment if the day is already published. Never start or
// wait for pool, sector or breadth calculations to read a single quote.
func stockQuote(day, code string) obj {
	mu.Lock()
	var ready *dayData
	if e := mem["day"+day]; e != nil && e.err == nil && time.Now().Before(e.until) {
		ready, _ = e.data.(*dayData)
	}
	mu.Unlock()
	if ready != nil {
		if i, ok := ready.ByCode[code]; ok {
			return ready.Rows[i].view()
		}
	}
	u := dailyUniverse(day)
	r := u.dailyRecord(code)
	if r == nil {
		return nil
	}
	names, _ := catalog()
	q := dailyQuote(r, u, names.Names[code], "")
	if basic, e := basicData(day); e == nil {
		for _, row := range basic.Items {
			if row[0] == code && row[1] == day {
				q.applyBasic(row)
				break
			}
		}
	}
	v := q.view()
	for _, field := range []string{"pool", "level", "yesterday", "reason"} {
		delete(v, field)
	}
	return v
}

func deskLines(s *studies.Series, bars []obj) error {
	lines, err := studies.Calculate(s, studies.Parameters{"ma": nil, "vol": nil, "macd": nil, "kdj": nil, "rsi": {"p1": 14}})
	if err != nil {
		return err
	}
	for _, keys := range [][3]string{{"vol5", "vol", "ma1"}, {"vol10", "vol", "ma2"}, {"ma5", "ma", "s1"}, {"ma10", "ma", "s2"}, {"ma20", "ma", "s3"}, {"ma30", "ma", "s4"}, {"ma60", "ma", "s5"}, {"dif", "macd", "dif"}, {"dea", "macd", "dea"}, {"macd", "macd", "hist"}, {"k", "kdj", "k"}, {"d", "kdj", "d"}, {"j", "kdj", "j"}, {"rsi", "rsi", "r1"}} {
		for i, v := range lines[keys[1]][keys[2]] {
			if v != nil {
				bars[i][keys[0]] = *v
			}
		}
	}
	return nil
}

func addOfficialClose(out obj, day, code string) {
	if r := dailyRecord(day, code); r != nil {
		out["officialClose"] = r[5]
	}
}

// Cutoff and ordinary observations may share raw minutes, never a daily close.
func minuteObservation(day, code, until string, live, replay bool) (obj, error) {
	out, err := intraday(day, code, until, live)
	if err == nil && !live && !replay && until == "15:00" {
		out = maps.Clone(out)
		addOfficialClose(out, day, code)
	}
	return out, err
}

func intraday(day, code, until string, live bool) (obj, error) {
	age := 15 * time.Minute
	if live {
		age = 30 * time.Second
	}
	return memo(fmt.Sprint("minutes", day, code, until, live), age, func() (obj, error) {
		var r table
		var rawTimes map[string]string
		var e error
		source := "Tushare stk_mins"
		if live {
			r, e = realtimeMinutes("rt_min", code, day, until)
			if e == nil {
				source = "Tushare rt_min_daily"
			}
		}
		if len(r.Items) == 0 {
			r, e = singleMinutes("stk_mins", code, day, until)
			source = "Tushare stk_mins"
			r, rawTimes = regularMinutes("stk_mins", code, "1", r)
			r.Items = slices.Clone(r.Items)
		}
		if e != nil {
			return nil, e
		}
		slices.SortFunc(r.Items, func(a, b []any) int { return cmp.Compare(str(a[1]), str(b[1])) })
		var rows []obj
		builds.Add(1)
		var volume, amount float64
		last := ""
		for _, bar := range r.Items {
			stamp := str(bar[1])
			if len(stamp) != 19 || stamp > iso(day)+" "+until+":00" || stamp <= last || !strings.HasPrefix(stamp, iso(day)) || str(bar[0]) != code {
				return nil, fmt.Errorf("分钟身份或日期不符")
			}
			if !closedSlot(stamp, 1) {
				continue
			}
			last = stamp
			vol, amt := missingNumber(bar[6]), missingNumber(bar[7])
			if vol > 0 && amt > 0 {
				amount += amt
				volume += vol
			}
			x := obj{"time": stamp[11:16], "tradeTime": cmp.Or(rawTimes[stamp], stamp), "close": lineNumber(positiveField(bar[5])), "vol": lineNumber(vol / 100)}
			if volume > 0 && finite(amount) && amount > 0 {
				x["avg"] = round(amount/volume, 3)
			}
			rows = append(rows, x)
		}
		out := obj{"date": day, "code": code, "rows": rows, "source": source, "cutoff": until}
		if len(rows) > 0 && num(rows[len(rows)-1]["close"]) > 0 {
			out["minuteTime"], out["minuteClose"] = last, rows[len(rows)-1]["close"]
		}
		return out, nil
	})
}
func book(code string) (obj, error) {
	return memo("book"+code, 12*time.Second, func() (obj, error) {
		m, e := quotes(code)
		if e != nil {
			return nil, e
		}
		v, ok := m[code]
		if !ok {
			return nil, fmt.Errorf("盘口未覆盖 %s", code)
		}
		return v, nil
	})
}
func track(day, anchor, pool, industry string) (obj, error) {
	builds.Add(1)
	if anchor >= day {
		return nil, fmt.Errorf("起始日须早于观察日")
	}
	a, e := dayFor(anchor)
	if e != nil {
		return nil, e
	}
	d, e := dayFor(day)
	if e != nil {
		return nil, e
	}
	if pool != "" && a.Pools.Rows[pool] == nil {
		return nil, fmt.Errorf("起始日缺少该池")
	}
	out := []obj{}
	var current []quote
	var absent []string
	for _, q := range a.Rows {
		if industry != "" && q.Industry != industry || pool == "yzt" && !q.Yesterday || pool != "" && pool != "yzt" && pool != q.Pool {
			continue
		}
		if j, ok := d.ByCode[q.Code]; ok {
			r := d.Rows[j]
			v := r.view()
			v["anchorClose"] = q.Close
			v["anchorLevel"] = q.Level
			v["rawChange"] = round((r.Close/q.Close-1)*100, 2)
			out = append(out, v)
			current = append(current, r)
		} else {
			absent = append(absent, q.Code)
		}
	}
	slices.SortFunc(out, func(a, b obj) int { return cmp.Compare(num(b["pct"]), num(a["pct"])) })
	return obj{"date": day, "anchor": anchor, "rows": out, "absent": absent, "stats": summarize(current), "total": len(out) + len(absent), "note": "名单固定于起始日，涨跌幅为观察日当日。跨日价差未复权，不代表交易收益。"}, nil
}
func limitDays(s string) int {
	n, _ := strconv.Atoi(s)
	if n < 1 {
		n = 10
	}
	return min(n, 30)
}
