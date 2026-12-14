package main

import (
	"crypto/sha256"
	"fmt"
	"math"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func historyFixture(t *testing.T) {
	t.Helper()
	old := dir
	dir = t.TempDir()
	t.Cleanup(func() { dir = old })
}
func historySample(t *testing.T, api string, p params, rows ...[]any) historySource {
	t.Helper()
	s := historySource{API: api, Params: p, Fields: historyFields[api], Origin: "test"}
	if e := save(s.path(), toJSON(table{Fields: strings.Split(s.Fields, ","), Items: rows})); e != nil {
		t.Fatal(e)
	}
	raw, e := os.ReadFile(s.path())
	if e != nil {
		t.Fatal(e)
	}
	s.SHA256 = fmt.Sprintf("%x", sha256.Sum256(raw))
	return s
}
func historyImport(t *testing.T, items ...historySource) *historyBook {
	t.Helper()
	v, e := prepareHistory(items)
	if e != nil || len(v["rejected"].([]string)) != 0 {
		t.Fatal(v, e)
	}
	b, e := openHistory()
	if e != nil || b == nil {
		t.Fatal(e)
	}
	return b
}
func TestHistorySourcesAndCorrections(t *testing.T) {
	historyFixture(t)
	const c = "300750.SZ"
	day := "20261210"
	a := historySample(t, "daily", params{"trade_date": day}, []any{c, day, 10., 12., 9., 11., nil, nil, 12., 120.})
	f := historySample(t, "adj_factor", params{"ts_code": c, "start_date": day, "end_date": day}, []any{c, day, 1.4})
	band := historySample(t, "stk_limit", params{"trade_date": day}, []any{c, day, 10., 11., 9.})
	b := historyImport(t, a, f, band)
	old := b.key()
	if historyImport(t, a).key() != old {
		t.Fatal("duplicate import changed generation")
	}
	pts, e := b.points(c, 0, 20261210)
	if e != nil || len(pts) != 1 || pts[0].V[histAmount] != 120000 || pts[0].V[histPrev] != 10 || pts[0].V[histFactor] != 1.4 || !math.IsNaN(pts[0].V[histTurn]) {
		t.Fatal(pts, e)
	}
	bad := f
	bad.SHA256 = "bad"
	v, e := prepareHistory([]historySource{bad})
	if e != nil || v["accepted"] != 0 || len(v["rejected"].([]string)) != 1 {
		t.Fatal(v, e)
	}
	other := historySample(t, "daily", params{"ts_code": c, "start_date": day, "end_date": "20261211"}, []any{c, day, 10., 12., 9., 10.5, 10., nil, 12., 120.})
	changed := historyImport(t, other)
	pts, _ = changed.points(c, 0, 20261210)
	if !math.IsNaN(pts[0].V[histClose]) || pts[0].V[histVolume] != 12 || changed.matches(c, 20261210, b) {
		t.Fatal(pts)
	}
	other.Revision = true
	revised := historyImport(t, other)
	pts, _ = revised.points(c, 0, 20261210)
	if pts[0].V[histClose] != 10.5 || pts[0].V[histFactor] != 1.4 {
		t.Fatal(pts)
	}
	if again := historyImport(t, other); again.key() != revised.key() {
		t.Fatal("repeated correction changed generation")
	}
	// Reopen without any raw cache reader. CRC damage must fail closed.
	openBooks.Lock()
	openBooks.book = nil
	openBooks.path = ""
	openBooks.Unlock()
	fresh, e := openHistory()
	if e != nil {
		t.Fatal(e)
	}
	if len(fresh.files) != 3 {
		t.Fatal(len(fresh.files))
	}
	fresh.files[0].small[10] ^= 1
	if _, e = fresh.points(c, 0, 20261210); e == nil {
		t.Fatal("corrupt block accepted")
	}
	if _, e = os.Stat(filepath.Join(dir, historyFolder, b.files[0].File+".json")); e != nil {
		t.Fatal(e)
	}
}
func TestHistorySuspensionsAndIncrementalPrefix(t *testing.T) {
	historyFixture(t)
	const c = "920171.BJ"
	old := "832171.BJ"
	mapping := historySample(t, "bse_mapping", params{}, []any{old, c})
	price := func(day string, n float64) historySource {
		return historySample(t, "daily", params{"trade_date": day}, []any{c, day, n, n, n, n, n - 1, nil, 11., 100.})
	}
	halt := historySample(t, "suspend_d", params{"trade_date": "20261208"}, []any{old, "20261208", nil, "S"})
	cal := historySample(t, "trade_cal", params{"exchange": "SSE", "is_open": "1", "start_date": "20261207", "end_date": "20261211"}, []any{"20261207"}, []any{"20261208"}, []any{"20261209"}, []any{"20261210"}, []any{"20261211"})
	b := historyImport(t, mapping, price("20261207", 10), halt, cal, price("20261210", 13))
	pts, e := b.prefix(c, 20261207, 20261210, 3)
	if e != nil || len(pts) != 3 || pts[1].Day != 20261209 || !math.IsNaN(pts[1].V[histClose]) {
		t.Fatal(pts, e)
	}
	q := &scanInputs{book: b, end: 20261210, factors: map[string]float64{c: 1}}
	r := &securityRow{extra: obj{}}
	r.Code = c
	r.date = "20261211"
	r.Close = 15
	s := tableRequest{plan: scanPlan{full: true, prices: true}}
	_, _, action, e := q.evaluate(s, r, nil)
	if action != "built" || e != nil {
		t.Fatal(action, e)
	}
	r.Close = 16
	_, _, action, e = q.evaluate(s, r, nil)
	if action != "reused" || e != nil {
		t.Fatal(action, e)
	}
	q.book = historyImport(t, price("20261211", 99))
	if len(q.book.files) != 2 || q.book.files[1].Rows != 1 {
		t.Fatal(q.book.index)
	}
	pts, _ = q.book.prefix(c, 20261207, 20261210, 0)
	if len(pts) != 3 || pts[2].V[histClose] != 13 {
		t.Fatal("future leaked", pts)
	}
	q.end = 20261211
	r.date = "20261214"
	n, _, action, e := q.evaluate(s, r, nil)
	if e != nil || action != "extended" || n != 5 {
		t.Fatal(n, action, e)
	}
	q.factors[c] = 2
	_, _, action, _ = q.evaluate(s, r, nil)
	if action != "built" {
		t.Fatal("basis change ignored")
	}
	q.book = historyImport(t, price("20261209", 12))
	_, _, action, _ = q.evaluate(s, r, nil)
	if action != "built" {
		t.Fatal("repair ignored")
	}
}
func TestHistoryRangeSplitAndStrategy(t *testing.T) {
	days := []string{"20261208", "20261209", "20261210", "20261211"}
	var calls []params
	h := &historyBatch{query: func(api string, p params, fields string) (table, error) {
		calls = append(calls, p)
		if api == "suspend_d" && p["start_date"] == days[0] && p["end_date"] == days[3] {
			return table{Items: make([][]any, 5000)}, fmt.Errorf("cap")
		}
		return table{}, nil
	}}
	if e := h.complete(nil, days, []string{"300750.SZ"}, []string{"daily", "adj_factor", "suspend_d"}); e != nil {
		t.Fatal(e)
	}
	if len(calls) != 5 || calls[0]["ts_code"] != "300750.SZ" || calls[3]["end_date"] != days[1] || calls[4]["start_date"] != days[2] {
		t.Fatal(calls)
	}
	calls = nil
	if e := h.complete(nil, days, nil, []string{"daily"}); e != nil || len(calls) != 4 || calls[3]["trade_date"] != days[3] {
		t.Fatal(calls, e)
	}
	h.query = func(string, params, string) (table, error) { return table{}, fmt.Errorf("40203") }
	if e := h.fetch("daily", "", days[:1]); e == nil || len(h.sources) != 0 {
		t.Fatal("rate limit published")
	}
}
func TestFiniteBoxIndependentOfDistantFactorGap(t *testing.T) {
	fields := []string{"boxz_breakout", "exist(boxz_breakout,1)", "boxz_upper"}
	for _, other := range []string{"", "macd_dif()", "td_bottom_confirm"} {
		var fx []tableFormula
		var ids []string
		expr := slices.Clone(fields)
		if other != "" {
			expr = append(expr, other)
		}
		for i, v := range expr {
			id := fmt.Sprintf("fx%d", i+1)
			ids = append(ids, id)
			kind := "number"
			if i == 1 {
				kind = "bool"
			}
			fx = append(fx, tableFormula{ID: id, Kind: kind, Expr: v})
		}
		s, e := parseTableRequest(url.Values{"fields": {strings.Join(ids, ",")}, "formulas": {string(toJSON(fx))}})
		if e != nil {
			t.Fatal(e)
		}
		var h []scanBar
		for i := range 40 {
			v := scanBar{day: shift("20261211", -i), close: 10, open: 10, low: 10, high: 10, volume: 1, factor: 1}
			if i == 0 {
				v.close = 11
				v.high = 11
				v.volume = 3
			}
			if i == 36 {
				v.factor = 0
			}
			h = append(h, v)
		}
		series, ok := s.plan.series(chartWindow{day: "20261211"}, h)
		r := &securityRow{extra: obj{}}
		s.evaluate(r, series, ok)
		if ok || r.extra["fx1"] != 1. || r.extra["fx2"] != true || r.extra["fx3"] != 10. || r.extra["fx4"] != nil {
			t.Fatal(other, r.extra)
		}
		series.High[len(h)-3] = math.NaN()
		r.extra = obj{}
		s.evaluate(r, series, ok)
		if r.extra["fx1"] != nil || r.extra["fx2"] != nil || r.extra["fx3"] != nil {
			t.Fatal("gap inside box", r.extra)
		}
	}
}

func TestSymbolOnlyFactorAvoidsMarketRead(t *testing.T) {
	historyFixture(t)
	const c = "300750.SZ"
	const d = "20261211"
	factor := historySample(t, "adj_factor", params{"ts_code": c, "start_date": d, "end_date": d}, []any{c, d, 1.25})
	b := historyImport(t, factor)
	before := netCalls.Load()
	q, e := newScanInputs(b, chartWindow{day: d, anchor: d, previous: "20261210"}, scanPlan{prices: true, full: true})
	if e != nil || q.factors != nil || netCalls.Load() != before {
		t.Fatal(e, "requested redundant market factors")
	}
}
