package main

import (
	"fmt"
	studies "guanlanweb/studies"
	"math"
	"net/url"
	"os"
	"os/exec"
	"slices"
	"testing"
	"time"
)

func TestG10PinnedSection(t *testing.T) {
	sessionClock(t, func(t *testing.T) {
		time.Sleep(3*time.Hour + 2*time.Second)
		day := today()
		dates := []string{day, "19991231"}
		memo("calendar"+day, time.Hour, func() ([]string, error) { return dates, nil })
		u := &universe{day: day, listed: map[string]bool{}, names: map[string]security{}, suspended: map[string]bool{}}
		f := &frame{date: day, at: iso(day) + " 11:00:01.000", end: "11:00:01", identity: u, carried: map[string]quote{}, sample: &sample{rows: map[string]tick{}}, stats: obj{}, limits: map[string][2]float64{}}
		for i := 1; i <= 110; i++ {
			c := fmt.Sprintf("%06d.SZ", i)
			u.listed[c] = true
			u.names[c] = security{Name: c}
			q := quote{Code: c, Name: c, Close: float64(i), Prev: 100, Pct: float64(i - 100), Amount: float64(i * 100), stamp: f.end, observedAt: f.at}
			if i <= 108 {
				f.rows = append(f.rows, q)
			} else if i == 109 {
				q.retained = true
				q.stamp = "10:59:00"
				q.observedAt = iso(day) + " 10:59:00.000"
				f.carried[c] = q
			}
		}
		memo("dcSets"+dates[1], time.Hour, func() (memberships, error) { return memberships{"BK1033.DC": u.listed}, nil })
		old, state := stream.frames, stream.state
		defer func() { stream.frames, stream.state = old, state }()
		stream.frames, stream.state = []*frame{f}, obj{"date": day}
		builds, requests := sectionBuilds.Load(), netCalls.Load()
		desk := func(view, asof string) obj {
			v, err := workQuery(dates, day, url.Values{"view": {view}, "asof": {asof}, "board": {"BK1033.DC"}})
			if err != nil {
				t.Fatal(view, err)
			}
			return v
		}
		rank := desk("stocks", f.at)
		pin := rank["asof"].(string)
		top := rank["rows"].([]obj)[0]
		if top["code"] != "000108.SZ" || top["close"] != 108. {
			t.Fatal("stale rank", top)
		}
		newer := *f
		newer.at = iso(day) + " 11:00:02.000"
		newer.rows = slices.Clone(f.rows)
		newer.rows[107].Close = 222
		stream.frames = []*frame{&newer, f}
		members := desk("members", pin)
		packet := members["packet"].(obj)["data"].(obj)
		rows := packet["rows"].([]obj)
		d := members["distribution"].(obj)
		if len(rows) != 110 || d["known"] != 108 || d["missing"] != 2 || packet["fetched"] != 108 || rows[108]["updated"] != false || rows[108]["tradeTime"] != iso(day)+" 10:59:00" || rows[108]["price"] != 109. || rows[109]["price"] != nil {
			t.Fatal(packet["fetched"], d, rows[108:])
		}
		args := "asof=" + url.QueryEscape(pin) + "&fields=code,name,price,change_pct,amount&limit=6000&sort=price"
		all := queryTable(t, args)
		if all["count"] != 110 || all["rows"].([]obj)[0]["price"] != 108. {
			t.Fatal("all", all["count"], all["rows"].([]obj)[0])
		}
		filtered := queryTable(t, args+"&minprice=55")
		if filtered["count"] != 54 || filtered["miss"] != 54 || filtered["unknown"] != 2 {
			t.Fatal("filter", filtered["count"], filtered["miss"], filtered["unknown"])
		}
		for _, suffix := range []string{"", "&codes=000108.SZ", "&board=BK1033.DC"} {
			v := queryTable(t, args+suffix)
			row := v["rows"].([]obj)[0]
			for _, pair := range [][2]string{{"code", "code"}, {"price", "close"}, {"change_pct", "pct"}, {"amount", "amount"}} {
				if row[pair[0]] != top[pair[1]] || row[pair[0]] != rows[107][pair[0]] || v["asof"] != pin {
					t.Fatal("projection", row, top, rows[107])
				}
			}
		}
		if n := sectionBuilds.Load() - builds; n != 1 || netCalls.Load() != requests {
			t.Fatal("section builds, requests", n, netCalls.Load()-requests)
		}
		t.Log("110 members, 108 current, 54/54/2 hit/miss/unknown, 1 section build, 0 upstream requests")
		if v := queryTable(t, "fields=code,price&codes=000108.SZ&asof="+url.QueryEscape(newer.at)); v["rows"].([]obj)[0]["price"] != 222. {
			t.Fatal("next version", v)
		}
	})
}

const sectionCode = "300750.SZ"

var sectionDays = []string{"20261211", "20261210", "20261209", "20261208", "20261207", "20261204", "20261203", "20261202", "20261201", "20261130",
	"20261127", "20261126", "20261125", "20261124", "20261123", "20261120", "20261119", "20261118", "20261117", "20261116",
	"20261113", "20261112", "20261111", "20261110", "20261109", "20261106", "20261105", "20261104", "20261103", "20261102"}

func sectionFixture(t *testing.T, missing string) (*deskObservation, chartWindow) {
	t.Helper()
	c, day := sectionCode, sectionDays[0]
	identitySample(t, day)
	u := &universe{day: day, listed: map[string]bool{c: true}, listDates: map[string]string{c: sectionDays[29]}, suspended: map[string]bool{}}
	memo("identities:"+day, time.Hour, func() (*universe, error) { return u, nil })
	var daily, factors, turn [][]any
	for i, d := range sectionDays {
		if missing == "session" && i == 3 {
			continue
		}
		price := 103.75 - float64(i)
		var vol any = 120.
		if d == missing {
			vol = nil
		}
		daily = append(daily, []any{c, d, price - 1, price + 2, price - 2, price, price - 1, nil, vol, 1200.})
		factors = append(factors, []any{c, d, 1.})
		turn = append(turn, []any{c, d, 1.5})
	}
	par := params{"ts_code": c, "start_date": sectionDays[29], "end_date": day}
	historyImport(t, historySample(t, "daily", par, daily...), historySample(t, "adj_factor", par, factors...), historySample(t, "daily_basic", par, turn...))
	q := quote{Code: c, Close: 103.75, High: 105.75, Low: 101.75, Open: 102.75, Prev: 102.75, Vol: 120., Amount: 1200000.}
	point := &deskObservation{frame: &frame{date: day, end: "15:00:00", identity: u, rows: []quote{q}, stats: obj{}}, anchor: day, until: "15:00"}
	return point, chartWindow{code: c, day: day, anchor: day, previous: sectionDays[1], until: "15:00", period: "101", adjust: "qfq"}
}

func TestG13ShareAndReopen(t *testing.T) {
	if root := os.Getenv("GUANLAN_TEST_G13_REOPEN"); root != "" {
		dir, apiKey = root, ""
		b, e := openHistory()
		if e != nil || b == nil {
			t.Fatal(e)
		}
		pts, e := b.points(sectionCode, 20261102, 20261211)
		if e != nil || len(pts) != 30 || pts[29].V[histClose] != 103.75 || pts[29].V[histVolume] != 120 || netCalls.Load() != 0 {
			t.Fatal(e, pts)
		}
		return
	}
	p, w := sectionFixture(t, "")
	before, reads := netCalls.Load(), historyBlockReads.Load()
	chart, err := w.series()
	if err != nil || len(chart.bars) != 30 {
		t.Fatal(err, len(chart.bars), chart.note)
	}
	lines, err := studies.Calculate(chart.input, studies.Parameters{"ma": nil, "macd": nil, "kdj": nil})
	if err != nil {
		t.Fatal(err)
	}
	count := studies.LineBuilds()
	spec, err := parseTableRequest(url.Values{"fields": {"code,price,volume_ratio_rt,fx1,fx2,fx3"}, "formulas": {`[{"id":"fx1","expr":"ma(close,30)","kind":"number"},{"id":"fx2","expr":"macd_dif()","kind":"number"},{"id":"fx3","expr":"kdj_k()","kind":"number"}]`}})
	if err != nil {
		t.Fatal(err)
	}
	facts, err := p.section()
	if err != nil {
		t.Fatal(err)
	}
	out := obj{}
	scope := []string{sectionCode}
	rows := facts.selectRows(sectionDays, scope, spec, "", out)
	spec.history(sectionDays, p, rows, out)
	if rows[0].value("volume_ratio_rt") != 1. || out["historyError"] != nil {
		t.Fatal(rows[0].value("volume_ratio_rt"), out)
	}
	for i, ref := range []*float64{lines["ma"]["s4"][29], lines["macd"]["dif"][29], lines["kdj"]["k"][29]} {
		got := rows[0].value(fmt.Sprintf("fx%d", i+1))
		if ref == nil || got != *ref {
			t.Fatal(i, got, ref, rows[0].extra, out)
		}
	}
	for _, period := range []string{"102", "103"} {
		w.period = period
		if series, e := w.series(); e != nil || len(series.bars) == 0 {
			t.Fatal(period, e)
		}
	}
	t.Logf("chart, screen, volume pace, week/month: reads=%d requests=%d repeated MA/MACD/KDJ builds=%d", historyBlockReads.Load()-reads, netCalls.Load()-before, studies.LineBuilds()-count)
	if historyBlockReads.Load()-reads != 1 || netCalls.Load() != before || studies.LineBuilds() != count {
		t.Fatal("duplicate work")
	}
	cmd := exec.Command(os.Args[0], "-test.run=^TestG13ShareAndReopen$")
	cmd.Env = append(os.Environ(), "GUANLAN_TEST_G13_REOPEN="+dir)
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatal(err, string(output))
	}
}

func TestG13PartialAndRevision(t *testing.T) {
	d := sectionDays[3]
	point, w := sectionFixture(t, d)
	source := &minuteSource{respond: func(api string, p params) (table, error) {
		if api != "daily" || p["ts_code"] != sectionCode || p["start_date"] != d || p["end_date"] != d {
			return table{}, fmt.Errorf("unwanted %s %v", api, p)
		}
		return table{Items: [][]any{{sectionCode, d, 240.}}}, nil
	}}
	client.Transport = source
	check := func(want, ratio float64) {
		t.Helper()
		got := point.volumePace(sectionDays, []string{sectionCode}).ratio(point.rows[0])
		chart, e := w.series()
		if e != nil || len(chart.bars) != 30 {
			t.Fatal(e, len(chart.bars))
		}
		bar := chart.bars[26]
		if got != ratio || bar.Close != 100.75 || math.IsNaN(bar.Volume) || bar.Volume != want || len(source.calls) != 1 {
			t.Fatal(got, bar, source.calls, chart.note)
		}
	}
	check(240, 0.8333)
	check(240, 0.8333)
	revision := historySample(t, "daily", params{"ts_code": sectionCode, "start_date": d, "end_date": d}, []any{sectionCode, d, nil, nil, nil, nil, nil, nil, 360., nil})
	revision.Revision = true
	historyImport(t, revision)
	check(360, 0.7143)
	t.Log("one day volume repair, one upstream call, revised volume and ratio, unchanged price")
}

func TestG13SessionWindowAndMarketRevision(t *testing.T) {
	const c = sectionCode
	days := sectionDays[:7]
	identitySample(t, days[0])
	var inputs []historySource
	// A halt belongs in the five-session denominator but is skipped by
	// a five-bar daily study. It cannot be replaced with the sixth day.
	for _, day := range days[1:] {
		if day == days[3] {
			inputs = append(inputs, historySample(t, "suspend_d", params{"trade_date": day}, []any{c, day, nil, "S"}))
			continue
		}
		inputs = append(inputs, historySample(t, "daily", params{"trade_date": day}, []any{c, day, 10., 11., 9., 10., 10., nil, 120., 150.}))
	}
	b := historyImport(t, inputs...)
	requests := netCalls.Load()
	p := &deskObservation{frame: &frame{date: days[0], end: "15:00:00"}, until: "15:00", anchor: days[0]}
	if mean := p.volumePace(days, []string{c}).mean[c]; mean != 0 {
		t.Fatal("used an older session", mean)
	}
	bars, err := b.prefix(c, dateID(days[6]), dateID(days[1]), 5)
	if err != nil || len(bars) != 5 || bars[0].Day != dateID(days[6]) {
		t.Fatal(bars, err)
	}
	check := func(want float64) {
		t.Helper()
		market, err := rawMarketDay(days[1])
		if err != nil || len(market.Items) != 1 || market.Items[0][8] != want || market.Items[0][5] != 10. || market.Items[0][9] != 150. || netCalls.Load() != requests {
			t.Fatal("market sample", market, err)
		}
	}
	check(120)
	patch := historySample(t, "daily", params{"ts_code": c, "start_date": days[1], "end_date": days[1]}, []any{c, days[1], nil, nil, nil, nil, nil, nil, 240., nil})
	patch.Revision = true
	historyImport(t, patch)
	check(240)
}

func TestG13LimitHistoryUsesRawCloses(t *testing.T) {
	point, _ := sectionFixture(t, "")
	var limits [][]any
	for i, d := range sectionDays[1:10] {
		close := 102.75 - float64(i)
		up := close + 10
		if i == 2 {
			up = close
		}
		limits = append(limits, []any{sectionCode, d, close - 1, up, close - 10})
	}
	par := params{"ts_code": sectionCode, "start_date": sectionDays[9], "end_date": sectionDays[1]}
	// The price factor differs before the event. Compare to the original limit.
	revision := historySample(t, "adj_factor", params{"ts_code": sectionCode, "start_date": sectionDays[3], "end_date": sectionDays[3]}, []any{sectionCode, sectionDays[3], 0.8})
	revision.Revision = true
	historyImport(t, revision)
	historyImport(t, historySample(t, "stk_limit", par, limits...))
	point.limits = map[string][2]float64{sectionCode: {110, 90}}
	point.identity.bands = table{Items: [][]any{{sectionCode, sectionDays[0], 102.75, 110., 90.}}}
	before := netCalls.Load()
	spec, e := parseTableRequest(url.Values{"fields": {"code,zt_count_10d,pct_5d"}})
	if e != nil {
		t.Fatal(e)
	}
	facts, e := point.section()
	if e != nil {
		t.Fatal(e)
	}
	out := obj{}
	rows := facts.selectRows(sectionDays, []string{sectionCode}, spec, "", out)
	spec.history(sectionDays, point, rows, out)
	if rows[0].value("zt_count_10d") != nil {
		t.Fatal("high above the reported limit must remain unknown", rows[0].extra)
	}
	// The original high exceeds the reported limit. Once that single field
	// is corrected, only the unadjusted close equals the limit.
	high := historySample(t, "daily", revision.Params, []any{sectionCode, sectionDays[3], nil, 100.75, nil, nil, nil, nil, nil, nil})
	high.Revision = true
	historyImport(t, high)
	rows = facts.selectRows(sectionDays, []string{sectionCode}, spec, "", out)
	spec.history(sectionDays, point, rows, out)
	if rows[0].value("zt_count_10d") != 1. || rows[0].value("pct_5d") == nil || netCalls.Load() != before || out["historyError"] != nil {
		t.Fatal(rows[0].extra, out, netCalls.Load()-before)
	}
}

func TestG13MissingSessionFetchesFormulaInputOnly(t *testing.T) {
	p, _ := sectionFixture(t, "session")
	source := &minuteSource{respond: func(api string, args params) (table, error) {
		if api != "daily" || args["ts_code"] != sectionCode || args["start_date"] != sectionDays[3] || args["end_date"] != sectionDays[3] {
			return table{}, fmt.Errorf("wrong request %s %v", api, args)
		}
		return table{Items: [][]any{{sectionCode, sectionDays[3], 240.}}}, nil
	}}
	client.Transport = source
	spec, e := parseTableRequest(url.Values{"fields": {"code,fx1"}, "formulas": {`[{"id":"fx1","expr":"sum(volume,5)","kind":"number"}]`}})
	if e != nil {
		t.Fatal(e)
	}
	facts, e := p.section()
	if e != nil {
		t.Fatal(e)
	}
	for range 2 {
		out := obj{}
		rows := facts.selectRows(sectionDays, []string{sectionCode}, spec, "", out)
		spec.history(sectionDays, p, rows, out)
		if rows[0].value("fx1") != 720. || len(source.calls) != 1 || out["historyError"] != nil {
			t.Fatal(out, rows[0].extra, source.calls)
		}
	}
	b, e := openHistory()
	if e != nil {
		t.Fatal(e)
	}
	pts, e := b.points(sectionCode, 20261208, 20261208)
	if e != nil || len(pts) != 1 || pts[0].V[histVolume] != 240. || !math.IsNaN(pts[0].V[histClose]) {
		t.Fatal(e, pts)
	}
}
