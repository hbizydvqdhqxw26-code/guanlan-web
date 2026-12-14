package main

import (
	"fmt"
	studies "guanlanweb/studies"
	"hash/maphash"
	"net/url"
	"runtime"
	"testing"
	"weak"
)

func TestMissingHeadAndAdjustmentDoNotEraseWindow(t *testing.T) {
	historyFixture(t)
	const code = "300750.SZ"
	var raw, adj [][]any
	for i := range 35 {
		d := shift("20261210", i-34)
		raw = append(raw, []any{code, d, 10., 11., 9., 10., 9., nil, 10., 100.})
		if i != 30 {
			adj = append(adj, []any{code, d, 1.})
		}
	}
	args := params{"ts_code": code, "start_date": raw[0][1].(string), "end_date": "20261210"}
	b := historyImport(t, historySample(t, "daily", args, raw...), historySample(t, "adj_factor", args, adj...))
	q := &scanInputs{book: b, end: 20261210, factors: map[string]float64{code: 1}}
	for expr, want := range map[string]any{"exist(volume>0,5)": true, "close>ma(close,10)": nil, "exist(volume>0,5) and close>ma(close,10)": nil, "exist(volume>0,5) or close>ma(close,10)": true, "exist(volume>0,5) or macd_dif()>0": true, "macd_dif()>0": nil} {
		s, e := planFormula(oneFormula(expr, "bool"))
		if e != nil {
			t.Fatal(e)
		}
		if s.formulas[0].window {
			s.formulas[0].Completed = true
			s.plan.forming = true
			s.plan.bars++
			s.plan.macdBars++
		}
		r := &securityRow{date: "20261211", extra: obj{}}
		r.Code = code
		_, _, _, e = q.evaluate(s, r, nil)
		if e != nil || r.extra["fx1"] != want {
			t.Fatal(expr, r.extra, want, e)
		}
	}
	s, _ := planFormula(oneFormula("macd_dea()", "number"))
	r := &securityRow{date: "20261211", extra: obj{}}
	r.Close = 12
	r.Code = code
	q.book = historyImport(t, historySample(t, "adj_factor", params{"trade_date": "20261206"}, []any{code, "20261206", 1.}))
	_, _, action, e := q.evaluate(s, r, nil)
	if e != nil || action != "built" || r.extra["fx1"] == nil {
		t.Fatal("gap repair", action, e, r.extra)
	}
	q.factors[code] = 2
	if _, _, a, _ := q.evaluate(s, r, nil); a != "built" {
		t.Fatal("basis", a)
	}
}
func TestWindowChartEventAndExpiry(t *testing.T) {
	bars := make([]studies.BarInput, 8)
	for i := range bars {
		bars[i] = studies.BarInput{Close: 1, Date: fmt.Sprintf("2026-12-%02d", i+1)}
	}
	bars[2].Close = 2
	input := studies.NewSeriesFromBars("300750.SZ", bars)
	raw := oneFormula("exist(close>1,3)", "bool")
	plot, note := screenPlot(chartWindow{period: "101"}, chartSeries{input: input, adjust: "qfq"}, 0, raw, "")
	if note != "" || len(plot.Series) != 3 {
		t.Fatal(plot, note)
	}
	for i, v := range plot.Series[1].Values {
		if (*v == 1) != (i == 2) {
			t.Fatal("event", i)
		}
		h := plot.Series[2].Values[i]
		if (h != nil && *h == 1) != (i >= 2 && i <= 4) {
			t.Fatal("expiry", i)
		}
	}
	s, _ := parseTableRequest(url.Values{"fields": {"fx1"}, "formulas": {raw}})
	for _, halt := range []bool{false, true} {
		r := &securityRow{suspended: halt, extra: obj{}}
		s.evaluate(r, input.WindowEndingAt(5, 6), true)
		if r.extra["fx1"] != halt {
			t.Fatal(r.extra)
		}
	}

}

func TestDevelopingCrossCloseRevisionAndPrefixRelease(t *testing.T) {
	historyFixture(t)
	const code = "300750.SZ"
	retired, previous := func() (weak.Pointer[historyBook], weak.Pointer[studies.BarBuffer]) {
		var raw, adj [][]any
		for i := range 36 {
			d := shift("20261210", i-35)
			raw = append(raw, []any{code, d, 10., 10., 10., 10., 10., nil, 100., 100.})
			adj = append(adj, []any{code, d, 1.})
		}
		args := params{"ts_code": code, "start_date": raw[0][1].(string), "end_date": "20261210"}
		b := historyImport(t, historySample(t, "daily", args, raw...), historySample(t, "adj_factor", args, adj...))
		q := &scanInputs{book: b, end: 20261210, factors: map[string]float64{code: 1}}
		s, err := planFormula(oneFormula("exist(cross(macd_dif(),macd_dea()),2)", "bool"))
		if err != nil || len(s.plan.macd) != 1 {
			t.Fatal(s.plan, err)
		}
		s.plan.macdBars++
		check := func(day string, price float64, forming, completed, want bool) {
			t.Helper()
			s.plan.forming = forming
			s.formulas[0].Completed = completed
			for _, fast := range []bool{true, false} {
				spec := s
				if !fast {
					spec.plan.macd = nil
				}
				r := &securityRow{date: day, extra: obj{}}
				r.Code, r.Close = code, price
				_, _, action, e := q.evaluate(spec, r, nil)
				if e != nil || r.extra["fx1"] != want {
					t.Fatal(day, price, forming, completed, fast, want, action, r.extra, e)
				}
				proof := r.extra["_signals"].(obj)["fx1"].([]studies.SignalWindow)[0]
				if want && (proof.Latest != "2026-12-11" || proof.Forming != (forming && day == "20261211") || *proof.Distance != 0) {
					t.Fatal(proof)
				}
			}
		}
		for _, price := range []float64{11, 9, 11, 10, 11} {
			check("20261211", price, true, false, price > 10)
			check("20261211", price, true, true, false)
		}
		check("20261211", 11, false, true, true)
		cache := &scanPrefixes[maphash.String(prefixSeed, code)%uint64(len(scanPrefixes))]
		buf := weak.Make(cache.buffer)
		prices := func(close float64) historySource {
			return historySample(t, "daily", params{"trade_date": "20261211"}, []any{code, "20261211", 10., 11., 9., close, 10., nil, 100., 100.})
		}
		q.book = historyImport(t, prices(11), historySample(t, "adj_factor", params{"trade_date": "20261211"}, []any{code, "20261211", 1.}))
		q.end = 20261211
		check("20261212", 9, true, true, true)
		changed := prices(9)
		changed.Revision = true
		q.book = historyImport(t, changed)
		check("20261212", 11, true, true, false)
		return weak.Make(b), buf
	}()
	// Lifecycle assertion only. Leave both production caches populated.
	runtime.GC()
	runtime.GC()
	if retired.Value() != nil || previous.Value() != nil {
		t.Error("retired history or replaced full buffer still reachable")
	}
}
