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
		b := c.candleFields(r, s.PrevClose[i])
		b["date"], b["unfinished"] = strings.ReplaceAll(r.Date, "-", ""), i == len(data.bars)-1 && c.unfinished(r.Date)
		b["vol"], b["amount"], b["turn"] = lineNumber(r.Volume), lineNumber(r.Amount), lineNumber(r.Turnover)
		if prev := s.PrevClose[i]; prev > 0 {
			b["prev"] = prev
		}
		c.describeCandle(b, i, r, s.PrevClose[i], data.listed)
		bars[i] = b
	}
	if err := deskLines(s, bars); err != nil {
		return nil, err
	}
	out := c.metadata(data)
	if data.adjust == "none" && adj != "none" {
		adj = "raw"
	}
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
	ready, _ := published[*dayData]("day" + day)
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
	if d, ok := published[*dayData]("day" + day); ok && d != nil {
		if i, found := d.ByCode[code]; found && d.Rows[i].Close > 0 {
			out["officialClose"] = d.Rows[i].Close
		}
	} else if r := dailyRecord(day, code); r != nil {
		out["officialClose"] = r[5]
	}
}

// Cutoff and ordinary observations may share raw minutes, never a daily close.
func minuteObservation(day, code, until string, live, replay bool) (obj, error) {
	out, err := intraday(day, code, until, live || !replay && day == today())
	if err == nil && !live && !replay && until == "15:00" {
		out = maps.Clone(out)
		addOfficialClose(out, day, code)
	}
	return out, err
}

func intraday(day, code, until string, live bool) (obj, error) {
	r, feed, e := readMinuteDay(code, day, until, live, false)
	if e != nil {
		return nil, e
	}
	rows := make([]obj, 0, len(r.Items))
	builds.Add(1)
	last := ""
	for _, bar := range r.Items {
		last = str(bar[1])
		clock := last[11:16]
		pt := r.totals[clock]
		x := obj{"time": clock, "tradeTime": cmp.Or(r.rawTimes[last], last), "close": lineNumber(positiveField(bar[5])), "vol": lineNumber(studies.Hands(missingNumber(bar[6]))), "amount": bar[7]}
		if !pt.MissingAmount {
			x["cumAmount"] = pt.Amount
		}
		if !pt.MissingVolume {
			x["cumShares"] = pt.Shares
		}
		if pt.average > 0 {
			x["avg"] = round(pt.average, 3)
		}
		rows = append(rows, x)
	}
	out := obj{"date": day, "code": code, "rows": rows, "source": "Tushare " + feed, "cutoff": until}
	if len(rows) > 0 && num(rows[len(rows)-1]["close"]) > 0 {
		out["minuteTime"], out["minuteClose"] = last, rows[len(rows)-1]["close"]
	}
	return out, nil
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
