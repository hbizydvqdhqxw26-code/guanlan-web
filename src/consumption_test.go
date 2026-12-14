package main

import (
	"math"
	"net/url"
	"testing"
	"time"

	studies "guanlanweb/studies"
)

func TestPeerMinutesKeepIndependentPrices(t *testing.T) {
	old := dir
	dir = t.TempDir()
	defer func() { dir = old }()
	const day = "20261211"
	p := params{"ts_code": "000001.SZ,300750.SZ,600000.SH", "freq": "1min", "start_date": "2026-12-11 09:30:00", "end_date": "2026-12-11 09:30:00"}
	_, err := cached("ts2stk_mins"+string(toJSON(p))+chartMinuteFields, 0, func() (table, error) {
		return table{Items: [][]any{
			{"000001.SZ", p["end_date"], nil, nil, nil, 12.5, nil, nil},
			{"300750.SZ", p["end_date"], nil, nil, nil, 202.0, nil, nil},
		}}, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	f := &frame{date: day, rows: []quote{{Code: "000001.SZ"}, {Code: "300750.SZ", Prev: 200}, {Code: "600000.SH", Prev: 10}}}
	result, err := peerMinutes(f, "09:30", []string{"300750.SZ", "000001.SZ", "600000.SH"})
	if err != nil {
		t.Fatal(err)
	}
	items := result["items"].([]obj)
	if len(items) != 2 || result["errors"].(map[string]string)["600000.SH"] == "" {
		t.Fatal(result)
	}
	first := items[0]["points"].([]obj)[0]
	if first["price"] != 12.5 || first["pct"] != nil || items[0]["pre_close"] != nil || items[1]["points"].([]obj)[0]["pct"] != 1.0 {
		t.Fatal(result)
	}
}

func TestFieldIsolation(t *testing.T) {
	q := quote{Code: "300750.SZ", Open: 203.19, High: 206.50, Low: 201, Close: 203.19, Vol: 1000, Amount: 20319000, Prev: 202.12, stamp: "11:00:02"}
	c := chartWindow{day: "20261211", code: q.Code, until: "11:00", period: "101", live: true, tick: q}
	// Identical valid closes. A missing field must not move the sample end.
	bars := make([]studies.BarInput, 80)
	for i := range bars {
		x := float64(125 + i)
		bars[i] = studies.BarInput{Date: iso(shift(c.day, i-80)), Open: x, High: x, Low: x, Close: x, Volume: 10, Amount: x * 1000}
	}
	var baseline []float64
	for _, field := range []string{"none", "reference", "amount", "volume", "both"} {
		c.tick = q
		switch field {
		case "reference":
			c.tick.Prev = 0
			c.tick.NoPct = true
		case "amount":
			c.tick.Amount = 0
		case "volume":
			c.tick.Vol = 0
		case "both":
			c.tick.Vol = 0
			c.tick.Amount = 0
		}
		b, _, err := c.developingBar()
		if err != nil {
			t.Error(field, err)
			continue
		}
		scaleBar(&b, 1)
		if b.Close != q.Close || math.IsNaN(b.Volume) != (c.tick.Vol == 0) || math.IsNaN(b.Amount) != (c.tick.Amount == 0) {
			t.Errorf("%s %+v", field, b)
		}
		s := studies.NewSeriesFromBars(c.code, append(bars, b))
		if math.IsNaN(s.PrevClose[len(bars)]) != (field == "reference") {
			t.Error("reference fallback", field)
		}
		overview := studies.ComputeChartSourceIndicators(c.code, append(bars, b), studies.SourceIndicatorOptions{Period: "101", PriceBasis: "qfq"})[len(bars)].Overview
		if overview == nil {
			t.Fatal(field, "missing overview")
		}
		if field == "reference" {
			if overview.PrevClose != nil || overview.ChangeVal != nil {
				t.Error("overview invented a reference")
			}
		} else if overview.PrevClose == nil || *overview.PrevClose != q.Prev || overview.ChangeVal == nil || math.Abs(*overview.ChangeVal-(q.Close-q.Prev)) > 1e-8 {
			t.Error(field, "overview ignores the same-basis reference")
		}
		for i, expr := range []string{"ma(close,5)", "ema(close,12)", "macd_hist(12,26,9)", "rsi(6)"} {
			line, e := studies.EvalExpr(expr, s)
			if e != nil {
				t.Fatal(e)
			}
			v := line[len(bars)]
			if !finite(v) {
				t.Fatal(expr)
			}
			if field == "none" {
				baseline = append(baseline, v)
			} else if len(baseline) != 4 || v != baseline[i] {
				t.Error(field, expr, v)
			}
		}
	}
}

func TestListingDayWithoutPrefix(t *testing.T) {
	const day = "20261211"
	const code = "920113.BJ"
	prev := "20261210"
	old := mem
	mem = map[string]*entry{}
	defer func() { mem = old }()
	seed := func(api, end, fields string, tt table) {
		p := params{"ts_code": code, "start_date": firstHistoryDay(prev), "end_date": end}
		memo("chart-table:"+api+string(toJSON(p))+fields, time.Minute, func() (table, error) { return tt, nil })
	}
	seed("daily", prev, dailyFields, table{})
	seed("daily_basic", prev, "ts_code,trade_date,turnover_rate", table{})
	seed("adj_factor", day, "ts_code,trade_date,adj_factor", table{Items: [][]any{{code, day, 1.}}})
	for _, period := range []string{"101", "102", "103"} {
		c := chartWindow{day: day, code: code, anchor: prev, until: "11:00", period: period, live: true, adjust: "qfq",
			tick: quote{Code: code, stamp: "11:00:02", FirstDay: true, Prev: 32.52, Open: 47, High: 48, Low: 46, Close: 47.08, Vol: 10, Amount: 47080}}
		d, e := c.daily(nil)
		if e != nil || len(d.bars) != 1 || d.bars[0].Close != 47.08 {
			t.Error(period, d.bars, e)
		}
		c.until = "15:00"
		if period == "101" && c.unfinished(iso(day)) {
			t.Error("closed session treated as developing")
		}
	}
}

func TestDailyRowsIndependent(t *testing.T) {
	const day = "20261211"
	const a = "300750.SZ"
	const b = "000001.SZ"
	old := mem
	mem = map[string]*entry{}
	defer func() { mem = old }()
	// Explicitly remove both sources of a reference even during a real-data run.
	memo("bands"+day, time.Minute, func() (table, error) { return table{}, nil })
	u := &universe{day: day, listed: map[string]bool{a: true, b: true}}
	memo("identities:"+day, time.Minute, func() (*universe, error) { return u, nil })
	memo("names"+today(), time.Minute, func() (directory, error) { return directory{}, nil })
	memo("pools"+day, time.Minute, func() (poolSet, error) { return poolSet{}, nil })
	memo("raw"+day, time.Minute, func() (table, error) {
		return table{Items: [][]any{{a, day, 201., 207., 200., 206.34, nil, nil, 123., nil}}}, nil
	})
	memo("dailyBasic:"+day, time.Minute, func() (table, error) { return table{Items: [][]any{{a, day, 1.2, nil, nil, nil, nil, 100.}}}, nil })
	d, e := dayFor(day)
	if e != nil || len(d.Rows) != 1 {
		t.Fatal(d, e)
	}
	if d.Summary["total"] != 0 || d.Summary["coverage"].(coverage).State == "complete" || d.Rows[0].Close != 206.34 {
		t.Fatal(d.Summary)
	}
	if d.Rows[0].TotalCap != nil || d.Rows[0].Cap == nil || *d.Rows[0].Cap != 1e6 {
		t.Fatal("float value leaked into total", d.Rows[0])
	}
	v, e := workQuery([]string{day, "20261210"}, day, url.Values{"view": {"stocks"}})
	if e != nil || v == nil {
		t.Fatal(e)
	}
}

func TestIndependentRollingFields(t *testing.T) {
	const code = "300750.SZ"
	var days []string
	var data [6]table
	for i := range data {
		d := shift("20261211", -i)
		days = append(days, d)
		data[i] = table{Items: [][]any{{code, d, 100., 103., 99., 101., 100., 1., 50., 150.}}}
	}
	// The sixth session supplies volume only. Amount is not a rolling input.
	data[5].Items[0][6] = nil
	data[1].Items[0][9] = nil
	if w := rollingFive(data, days, [6]map[string]float64{})[code]; w.Return == nil || *w.Return != 5.101 || w.Vol == nil || *w.Vol != 1 {
		t.Fatal("rolling window depended on an unrelated field", w)
	}
	data[0].Items[0][6] = nil
	got := rollingFive(data, days, [6]map[string]float64{})[code]
	if got.Return != nil || got.Vol == nil || *got.Vol != 1 {
		t.Fatal("volume depended on reference")
	}
	data[0].Items[0][6] = 100.
	data[1].Items[0][8] = nil
	got = rollingFive(data, days, [6]map[string]float64{})[code]
	if got.Vol != nil || got.Return == nil || *got.Return != 5.101 {
		t.Fatal("return depended on volume")
	}
}

func TestPartialQuotePublishesOnlyKnownSample(t *testing.T) {
	const day = "20261211"
	const c = "300750.SZ"
	at := time.Date(2026, 12, 11, 11, 0, 5, 0, sh)
	u := universe{day: day, listed: map[string]bool{c: true, "600000.SH": true}}
	row := []any{c, "宁德时代", "2026-12-11 11:00:01", nil, 203., 205., 201., 204., 10000., 2040000., nil, nil, nil, nil, nil}
	var kept table
	v := u.inspect(table{Items: [][]any{row}}, "盘中", at, nil, &kept)
	if v.err() == nil || v.Missing != 1 || len(kept.Items) != 1 {
		t.Fatal(v)
	}
	f, err := parseFrame(&u, kept, at.Format(time.DateTime))
	if err != nil {
		t.Fatal(err)
	}
	f.coverage = v
	f.depth = map[string]l1{c: {Time: str(row[2])}}
	f.enrich(nil, table{})
	q := quoteFeed{changed: make(chan struct{})}
	q.finish(f, nil, obj{"date": day}, time.Second)
	if q.version != 1 || len(q.frames) != 1 || q.frames[0] != f || f.dayBar(c)["close"] != 204. || f.stats["total"] != 0 || f.stats["sampleOnly"] != true {
		t.Fatal("lost stock or falsely complete")
	}
	kept = table{}
	v = u.inspect(table{Items: [][]any{row, row}}, "盘中", at, nil, &kept)
	if len(kept.Items) > 0 || v.Duplicate != 1 {
		t.Fatal("ambiguous duplicate accepted")
	}
}

func TestMinutePriceWithoutAmount(t *testing.T) {
	c := chartWindow{day: "20261211", code: "300750.SZ", until: "09:31"}
	a := []any{c.code, "2026-12-11 09:30:00", 10., 10., 10., 10., 100., 1000.}
	b := []any{c.code, "2026-12-11 09:31:00", 10., 12., 9., 11., 200., nil}
	bar, e := c.aggregateMinutes(minuteFixtureTable(c.day, table{Items: [][]any{a, b}}))
	if e != nil || bar.RawClose != 11 || bar.Volume != 3 || !math.IsNaN(bar.Amount) {
		t.Fatal(bar, e)
	}
	b[6] = nil
	b[7] = 2200.
	bar, e = c.aggregateMinutes(minuteFixtureTable(c.day, table{Items: [][]any{a, b}}))
	if e != nil || bar.RawClose != 11 || !math.IsNaN(bar.Volume) || bar.Amount != 3200 {
		t.Fatal(bar, e)
	}
}

func TestMarketComparisonsByField(t *testing.T) {
	v := summarize([]quote{{Close: 11, Pct: 10, Amount: 100, VWAP: 10}, {Close: 10, Pct: -1}})
	v["sampleOnly"] = true
	v["coverage"] = coverage{Expected: 2, Invalid: 1, State: "partial"}
	r := comparisonFields(v)
	if r["up"] != 1 || r["down"] != 1 || r["amount"] != nil || r["abovePct"] != nil || v["amount"] != 100. {
		t.Fatal(v, r)
	}
	v["amountCount"] = 2
	if r = comparisonFields(v); r["amount"] == nil || r["up"] != 1 || r["abovePct"] != nil {
		t.Fatal(r)
	}
	v["coverage"] = coverage{Expected: 5579, State: "partial"}
	if r = comparisonFields(v); r["up"] != nil || r["amount"] != nil || v["up"] != 1 {
		t.Fatal(v, r)
	}
}
func TestReplayKeepsPricesWhenAmountMissing(t *testing.T) {
	const code = "300750.SZ"
	state := map[string]*minuteState{code: {ref: 10, up: 11, down: 9}}
	for i, value := range []float64{50, 0, 200} {
		g := map[string]minutePoint{code: {Code: code, Close: 11, High: 11, Amount: value, MissingAmount: i == 1}}
		r := processTestInterval("10:00", g, state, 0)
		if r["up"] != 1 || r["atUp"] != 1 {
			t.Fatal(r)
		}
		if r["members"] != nil || r["detail"] != nil || state[code].MissingAmount != (i > 0) || state[code].Amount != []float64{50, 0, 0}[i] {
			t.Fatal("incorrect cumulative amount", r)
		}
	}
}

func TestIndependentShareFields(t *testing.T) {
	const day = "20261211"
	const code = "300750.SZ"
	f := frame{date: day, rows: []quote{{Code: code, Close: 203.19}}, depth: map[string]l1{code: {Time: "2026-12-11 11:00:00"}}}
	dup := []any{"000001.SZ", day, 110., 100.}
	row := []any{code, day, nil, 90.}
	data := table{Items: [][]any{dup, row, dup, {"bad"}}}
	first := readEquity(day, data)
	if len(first.rows) != 1 {
		t.Fatal(first.rows)
	}
	f.shares = first.rows
	if v := f.dayBar(code); v["totalShares"] != nil || v["floatShares"] != 900000. || v["close"] != 203.19 {
		t.Fatal(v)
	}
	row[2], row[3] = 120., nil
	next := readEquity(day, data)
	f.shares = next.rows
	if v := f.dayBar(code); v["totalShares"] != 1200000. || v["floatShares"] != nil || first.digest == next.digest {
		t.Fatal(v)
	}
	row[3] = 121.
	f.shares = readEquity(day, data).rows
	if v := f.dayBar(code); v["totalShares"] != 1200000. || v["floatShares"] != 1210000. || v["close"] != 203.19 {
		t.Fatal(v)
	}
}
