package main

import (
	"bytes"
	studies "guanlanweb/studies"
	"math"
	"net/url"
	"os"
	"testing"
)

func chartHistoryTest(t *testing.T) {
	t.Helper()
	if os.Getenv("OBSERVE_CONFIG") == "" {
		t.Skip("requires configured historical data")
	}
	key := apiKey
	t.Cleanup(func() { apiKey = key })
	if err := configure(os.Getenv("OBSERVE_CONFIG")); err != nil {
		t.Fatal(err)
	}
	old := dir
	dir = "../output/data"
	t.Cleanup(func() { dir = old })
}
func TestDecisionParity(t *testing.T) {
	chartHistoryTest(t)
	for _, day := range []string{"20261210", "20261202"} {
		c, e := chartPoint([]string{day}, day, "300750.SZ", url.Values{})
		if e != nil {
			t.Fatal(e)
		}
		d, e := c.series()
		if e != nil {
			t.Fatal(e)
		}
		s := d.input
		l, e := studies.Calculate(s, studies.Parameters{"macd": nil})
		if e != nil {
			t.Fatal(e)
		}
		n := s.Len()
		p, _ := studies.Compile("macd_hist(12,26,9)")
		v, ok := p.EvalValueAtDate(s, s.Dates[n-1])
		h := *l["macd"]["hist"][n-1]
		t.Logf("date=%s rows=%d chart=%.12f dateFormula=%.12f", day, n, h, v)
		if !ok || h != v {
			t.Fail()
		}
		if day == "20261202" {
			continue
		}
		for _, expr := range []string{"macd_hist(12,26,9)>0", "macd_dif(12,26)>0", "close>ema(close,12)", "rsi(6)>50", "ma(close,5)>ma(close,20)", "cross(macd_dif(12,26),macd_dea(12,26,9))"} {
			p, e := studies.Compile(expr)
			if e != nil {
				t.Fatal(e)
			}
			m, k := p.EvalSeries(s)
			flips, missing := 0, 0
			for i, date := range s.Dates {
				g := p.EvalAtDate(s, date)
				if k[i] != (g != studies.EvalUnknown) {
					missing++
				} else if k[i] && m[i] != (g == studies.EvalHit) {
					flips++
				}
			}
			t.Logf("%s flips=%d missing=%d", expr, flips, missing)
			if flips+missing != 0 {
				t.Fail()
			}
		}
	}
}
func TestProviderFactorComparison(t *testing.T) {
	if os.Getenv("FACTOR_REFERENCE") != "1" {
		t.Skip("optional provider reference")
	}
	chartHistoryTest(t)
	const code = "300750.SZ"
	const day = "20261210"
	c, _ := chartPoint([]string{day}, day, code, url.Values{"adj": {"raw"}})
	d, e := c.series()
	if e != nil {
		t.Fatal(e)
	}
	sr := studies.NewSeriesFromBars(code, d.bars)
	fields := "ts_code,trade_date,close,ema_bfq_10,macd_dif_bfq,macd_dea_bfq,macd_bfq,rsi_bfq_6,atr_bfq"
	tbl, e := ts("stk_factor_pro", params{"ts_code": code, "start_date": "20261102", "end_date": day}, fields, 0)
	if e != nil {
		t.Fatal(e)
	}
	// A rounded factor series need not obey a single continuous recursion.
	byDate := map[string][]any{}
	for _, r := range tbl.Items {
		byDate[iso(str(r[1]))] = r
	}
	maxEMAResidual, maxDEALag, maxHistResidual := 0., 0., 0.
	for i := 1; i < len(sr.Dates); i++ {
		cur, prev := byDate[sr.Dates[i]], byDate[sr.Dates[i-1]]
		if cur == nil || prev == nil {
			continue
		}
		maxEMAResidual = math.Max(maxEMAResidual, math.Abs(num(cur[3])-(num(prev[3])*9+num(cur[2])*2)/11))
		maxDEALag = math.Max(maxDEALag, math.Abs(num(cur[5])-(num(prev[5])*4+num(cur[4]))/5))
		maxHistResidual = math.Max(maxHistResidual, math.Abs(num(cur[6])-2*(num(cur[4])-num(cur[5]))))
	}
	t.Logf("reference internal residual max EMA10=%.8f DEA9=%.8f MACD=2*(DIF-DEA) %.8f", maxEMAResidual, maxDEALag, maxHistResidual)
	// External audit only. Check a rectangular TR window separately from the
	// chart's original Wilder smoothing without changing chart values.
	maxRect := 0.
	for i := 20; i < sr.Len(); i++ {
		r, ok := byDate[sr.Dates[i]]
		if !ok {
			continue
		}
		sum := 0.
		for j := i - 19; j <= i; j++ {
			sum += max(sr.High[j], sr.Close[j-1]) - min(sr.Low[j], sr.Close[j-1])
		}
		maxRect = math.Max(maxRect, math.Abs(sum/20-num(r[8])))
	}
	t.Logf("provider ATR20 vs simple TR mean maxAbs=%.8f", maxRect)
	for j, x := range []string{"close", "ema(close,10)", "macd_dif(12,26)", "macd_dea(12,26,9)", "macd_hist(12,26,9)", "rsi(6)", "atr(20)"} {
		p, e := studies.Compile(x)
		if e != nil {
			t.Fatal(e)
		}
		n := 0
		delta := 0.
		var local, remote float64
		for _, r := range tbl.Items {
			if str(r[0]) != code || str(r[1]) > day {
				t.Fatal("invalid reference")
			}
			v, ok := p.EvalValueAtDate(sr, iso(str(r[1])))
			w := missingNumber(r[j+2])
			if !ok || math.IsNaN(w) {
				continue
			}
			n++
			delta = math.Max(delta, math.Abs(v-w))
			if str(r[1]) == "20261202" {
				local, remote = v, w
			}
		}
		t.Logf("bfq %s pairs=%d maxAbs=%.8f 1202 local=%.9f provider=%.9f", x, n, delta, local, remote)
		if n == 0 || j == 0 && delta != 0 {
			t.Fail()
		}
	}
}

// Exercise the shared frame consumer with actual cumulative morning OHLCV,
// then a second controlled update in the same clock minute. Not a live-market test.
func TestSharedFrameCandle(t *testing.T) {
	chartHistoryTest(t)
	dates := []string{"20261211", "20261210"}
	const code = "300750.SZ"
	windows := map[string]chartSeries{}
	for _, hm := range []string{"10:30", "10:59", "11:00"} {
		c, e := chartPoint(dates, dates[0], code, url.Values{"until": {hm}})
		if e != nil {
			t.Fatal(e)
		}
		d, e := c.series()
		if e != nil {
			t.Fatal(e)
		}
		b := d.bars[len(d.bars)-1]
		if b.Date != "2026-12-11" || !math.IsNaN(b.Turnover) {
			t.Fatalf("invalid unfinished %s %+v %s", hm, b, d.note)
		}
		drawer, err := workQuery(dates, dates[0], url.Values{"view": {"minute"}, "code": {code}, "until": {hm}})
		if err != nil {
			t.Fatal(err)
		}
		rows := drawer["rows"].([]obj)
		if len(rows) == 0 || rows[len(rows)-1]["time"] != hm || num(rows[len(rows)-1]["close"]) != b.RawClose || drawer["prev"] != b.PrevClose {
			t.Fatal("drawer and daily disagree", hm)
		}
		windows[hm] = d
		t.Logf("%s open %.2f high %.2f low %.2f close %.2f lots %.2f yuan %.2f", hm, b.Open, b.High, b.Low, b.Close, b.Volume, b.Amount)
	}
	source := windows["11:00"]
	b := source.bars[len(source.bars)-1]
	var prev, prevLine float64
	for i, sec := range []string{"11:00:03", "11:00:18"} {
		tickClose := b.RawClose + float64(i)*.05
		f, e := parseFrame(&universe{day: dates[0], listed: map[string]bool{code: true}}, table{Items: [][]any{{code, "宁德时代", "2026-12-11 " + sec, b.PrevClose, b.RawOpen, math.Max(b.RawHigh, tickClose), b.RawLow, tickClose, b.Volume*100 + float64(i*100), b.Amount + float64(i*100)*tickClose}}}, "2026-12-11 "+sec)
		if e != nil {
			t.Fatal(e)
		}
		c := chartWindow{period: "101", anchor: dates[1], day: dates[0], until: "11:00", adjust: "qfq", live: true, code: code}
		if e = c.bindFrame(f); e != nil {
			t.Fatal(e)
		}
		v, e := c.series()
		if e != nil {
			t.Fatal(e)
		}
		last := v.bars[len(v.bars)-1]
		ma := *v.rows()[len(v.rows())-1].MA5
		if last.Date != b.Date || last.Close != tickClose || i > 0 && (last.Close == prev || ma == prevLine) || c.metadata(v)["at"] != f.at {
			t.Fatal("stale frame", last, ma)
		}
		if i == 0 && last.Volume != b.Volume {
			t.Fatal("volume", last.Volume, b.Volume)
		}
		t.Logf("controlled at=%s close=%.4f MA5=%.4f generation=%d", c.at, last.Close, ma, v.generation)
		prev, prevLine = last.Close, ma
		f.rows[0].stamp = "11:01:00"
		c.tick = quote{}
		if e = c.bindFrame(f); e != nil || c.tick.Close != 0 {
			t.Fatal("future tick admitted")
		}
	}
	for _, k := range []string{"D", "W", "M"} {
		p := url.Values{"period": {k}, "until": {"11:00"}, "adj": {"qfq"}, "view": {"kline"}}
		sm, err := stock(dates, dates[0], code, p)
		if err != nil {
			t.Fatal(err)
		}
		cm, err := chartQuery(dates, dates[0], code, p)
		if err != nil {
			t.Fatal(err)
		}
		rows := sm["bars"].([]obj)
		bar := rows[len(rows)-1]
		hist := cm["series"].(studies.Lines)["macd"]["hist"]
		if bar["close"] != b.Close || bar["macd"] != *hist[len(hist)-1] || cm["unfinished"] != true {
			t.Fatal(k, bar)
		}
		t.Logf("aligned %s %v MACD %v", k, bar["close"], bar["macd"])
	}
}
func TestRawMinuteIntegrity(t *testing.T) {
	for stamp, want := range map[string]bool{"11:05:00": true, "11:01:00": false, "11:05:07": false, "11:45:00": false, "13:00:00": false, "13:05:00": true} {
		if closedSlot("2026-12-11 "+stamp, 5) != want {
			t.Fatal(stamp)
		}
	}
	c := chartWindow{day: "20261211", until: "09:31", code: "300750.SZ"}
	a := []any{c.code, "2026-12-11 09:30:00", 10., 10., 10., 10., 100., 1000.}
	b := []any{c.code, "2026-12-11 09:31:00", 10., 12., 9., 11., 200., 2200.}
	if v, e := c.aggregateMinutes(minuteFixtureTable(c.day, table{Items: [][]any{b, a}})); e != nil || v.RawOpen != 10 || v.RawClose != 11 || v.Volume != 3 || v.Amount != 3200 {
		t.Fatal(v, e)
	}
	for _, row := range [][]any{a, b} {
		got, err := c.aggregateMinutes(minuteFixtureTable(c.day, table{Items: [][]any{row}}))
		if err != nil || got.RawClose != row[5] || row[1] == a[1] && got.Volume != 1 || row[1] == b[1] && (finite(got.Volume) || finite(got.Amount)) {
			t.Fatal("lost available minute", got, err)
		}
	}
	zero := []any{c.code, "2026-12-11 09:30:00", 99., 99., 99., 99., 0., nil}
	if got, err := c.aggregateMinutes(minuteFixtureTable(c.day, table{Items: [][]any{zero, b}})); err != nil || got.RawOpen != 10 || got.RawHigh != 12 || got.Volume != 2 || finite(got.Amount) {
		t.Fatal(got, err)
	}
	for _, items := range [][][]any{{zero}, {a, b, b}, {a, append([]any{c.code, "2026-12-11 09:32:00"}, b[2:]...)}} {
		if _, e := c.aggregateMinutes(minuteFixtureTable(c.day, table{Items: items})); e == nil {
			t.Fatal("accepted no trades, duplicate or future bars")
		}
	}
}
func TestHistoricalAdjustmentAndPrefix(t *testing.T) {
	chartHistoryTest(t)
	const code = "300750.SZ"
	dates := []string{"20261211", "20261210", "20260807"}
	var first, full chartSeries
	for _, day := range []string{"20260807", "20261210"} {
		c, e := chartPoint(dates, day, code, url.Values{})
		if e != nil {
			t.Fatal(e)
		}
		v, e := c.series()
		if e != nil {
			t.Fatal(e)
		}
		if day == dates[2] {
			first = v
		} else {
			full = v
		}
	}
	n := len(first.bars)
	if n == 0 || len(full.bars) <= n || full.bars[n-1].Date != first.bars[n-1].Date {
		t.Fatal("axis")
	}
	t.Logf("0807 direct %.6f later basis %.6f", first.bars[n-1].Close, full.bars[n-1].Close)
	if first.bars[n-1].Close != 388.07 || first.factorDate != "20260807" || first.bars[n-1].Close == full.bars[n-1].Close {
		t.Fatal("basis")
	}
	cfg := studies.Parameters{"ma": nil, "ema": nil, "macd": nil, "atr": nil, "rsi": nil, "kdj": nil}
	// Same price basis, but append more observations after the cutoff.
	series := studies.NewSeriesFromBars(code, full.bars)
	all, e := studies.Calculate(series, cfg)
	if e != nil {
		t.Fatal(e)
	}
	for _, size := range []int{17, 103, 280, 420, 1020, n} {
		prefix := studies.NewSeriesFromBars(code, full.bars[:size])
		lines, e := studies.Calculate(prefix, cfg)
		if e != nil {
			t.Fatal(e)
		}
		for id, group := range lines {
			for k, vs := range group {
				if !bytes.Equal(toJSON(vs), toJSON(all[id][k][:size])) {
					t.Fatalf("future changed %s/%s at %d", id, k, size)
				}
			}
		}
		rows := studies.ComputeChartSourceIndicators(code, full.bars[:size], studies.SourceIndicatorOptions{Period: "101", PriceBasis: "qfq"})
		if !bytes.Equal(toJSON(rows[size-1]), toJSON(full.rows()[size-1])) {
			t.Logf("row mismatch %d", size)
			t.Fail()
		}
	}
}
