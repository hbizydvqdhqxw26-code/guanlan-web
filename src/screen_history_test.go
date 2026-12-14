package main

import (
	"math"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	studies "guanlanweb/studies"
)

func TestScanBooleanAndHistoryBoundaries(t *testing.T) {
	p := url.Values{"fields": {"code"}, "where": {`{"any":[{"all":[{"field":"is_st","eq":false},{"field":"price","min":10,"strict":true}]},{"field":"opened","eq":true}]}`}}
	s, e := parseTableRequest(p)
	if e != nil || !s.needs("is_st") || !s.needs("opened") {
		t.Fatal(s, e)
	}
	r := &securityRow{extra: obj{"opened": false}}
	if s.matches(r) != studies.EvalUnknown {
		t.Fatal("unknown OR false")
	}
	r.Close = 10
	if s.matches(r) != studies.EvalMiss {
		t.Fatal("strict boundary")
	}
	r.extra["opened"] = true
	if s.matches(r) != studies.EvalHit {
		t.Fatal("true OR false")
	}
	ev := (quote{Close: 9, High: 11}).events(11, 9, false)
	if ev.upper != false || ev.lower != true || ev.touched != true || ev.opened != true {
		t.Fatal("overlap lost")
	}
	partial := indexPool([]poolRow{{C: "000001"}}, true)
	if partial.member("000001.SZ") != true || partial.member("000002.SZ") != nil {
		t.Fatal("incomplete list")
	}
	for _, limits := range [][2]float64{{99999.99, 0}, {99999.999, .01}, {999999.999, .01}} {
		b := scanBar{close: 10, high: 12}
		b.bindLimit([]any{"code", "day", 9., limits[0], limits[1]})
		if b.up != 0 || b.down != 0 {
			t.Fatal(limits, b)
		}
	}
	for _, expr := range []string{"ref(in_zt,1)", "ma(main_net,5)", "count(is_st,20)", "ref(volume_ratio_rt,1)", "ref(price,2)", "foo(1)", "roe"} {
		p := url.Values{"fields": {"fx1"}, "formulas": {string(toJSON([]tableFormula{{ID: "fx1", Expr: expr, Kind: "number"}}))}}
		if _, err := parseTableRequest(p); err == nil {
			t.Error("unavailable series", expr)
		}
	}
}

func TestScanCustomAndDependencies(t *testing.T) {
	old := dir
	dir = t.TempDir()
	t.Cleanup(func() { dir = old })
	spec := studies.CustomIndicatorSpec{ID: "scan_demo", Name: "日均价", Abbr: "DEMO", Kind: "pane", Glossary: studies.TermGlossary{Summary: "测试输入"},
		Vars:    []studies.CustomIndicatorVar{{Key: "two", Expression: "ma(close,2)"}},
		Outputs: []studies.CustomIndicatorOutput{{Key: "signal", Type: "line", Expression: "two+1"}}}
	if err := os.WriteFile(filepath.Join(dir, "chart-indicators.json"), toJSON([]studies.CustomIndicatorSpec{spec}), 0600); err != nil {
		t.Fatal(err)
	}
	s, err := parseTableRequest(url.Values{"fields": {"fx1"}, "formulas": {`[{"id":"fx1","kind":"number","expr":"custom.scan_demo.signal"}]`}})
	if err != nil || s.plan.full || s.plan.events || s.plan.bars != 2 || !s.plan.prices {
		t.Fatal(err, s.plan)
	}
	r := &securityRow{extra: obj{}}
	s.evaluate(r, &studies.Series{Close: []float64{10, 12}, Dates: []string{"2026-12-10", "2026-12-11"}}, true)
	if r.extra["fx1"] != 12. {
		t.Fatal(r.extra)
	}
	s, err = parseTableRequest(url.Values{"fields": {"fx1"}, "formulas": {`[{"id":"fx1","kind":"bool","expr":"exist(is_zt,10) and macd_dif()>0"}]`}})
	if err != nil || s.plan.eventBars != 10 || !s.plan.full || !s.plan.prices {
		t.Fatal(err, s.plan)
	}
}

func TestScanPriceAndPoolIndependence(t *testing.T) {
	p := url.Values{"fields": {"fx1,fx2,fx3,fx4,fx5"}, "formulas": {`[
 {"id":"fx1","expr":"count(is_zt,2)","kind":"number"},
 {"id":"fx2","expr":"in_zt","kind":"bool"},
 {"id":"fx3","expr":"is_dt","kind":"bool"},
 {"id":"fx4","expr":"ma(close,2)","kind":"number"},
 {"id":"fx5","expr":"ma(volume,2)","kind":"number"}]`}}
	s, err := parseTableRequest(p)
	if err != nil {
		t.Fatal(err)
	}
	w := chartWindow{day: "20261211", previous: "20261210"}
	h := []scanBar{{day: w.day, close: 9, high: 11, prev: 10, factor: 2, volume: 50, down: 1}, {day: w.previous, close: 20, high: 20, prev: 19, factor: 1, volume: 100, up: 1}}
	series, ok := s.plan.series(w, h)
	r := &securityRow{extra: obj{}}
	s.evaluate(r, series, ok)
	if r.extra["fx1"] != 1. || r.extra["fx2"] != nil || r.extra["fx3"] != true || r.extra["fx4"] != 9.5 || r.extra["fx5"] != 75. {
		t.Fatal(r.extra)
	}
	h[1].factor = 0
	h[1].up = math.NaN()
	series, ok = s.plan.series(w, h)
	r.extra = obj{"in_zt": false}
	s.evaluate(r, series, ok)
	if ok || r.extra["fx4"] != nil || r.extra["fx5"] != 75. || r.extra["fx2"] != false || r.extra["fx1"] != nil {
		t.Fatal(r.extra)
	}
}

// Both market-date windows and full recurrences must agree with independently
// loaded professional chart bars, on hits and misses and a developing candle.
func TestScanChartParity(t *testing.T) {
	chartHistoryTest(t)
	dates, err := calendar()
	if err != nil {
		t.Fatal(err)
	}
	const day = "20261211"
	expr := []string{"ma(close,20)", "macd_dif()", "macd_dea()", "cross(macd_dif(),macd_dea())", "exist(td_bottom_confirm,5)", "boxz_breakout", "volume>ref(ma(volume,5),1)", "ma(close,5)>ma(close,10) and ma(close,10)>ma(close,20)", "close>ma(close,20)"}
	var fx []tableFormula
	fields := []string{"code", "price", "pct_20d", "in_zt", "main_net", "opened", "first_seal"}
	for i, x := range expr {
		id := "fx" + string(rune('1'+i))
		fx = append(fx, tableFormula{ID: id, Expr: x, Kind: "number"})
		fields = append(fields, id)
	}
	for _, until := range []string{"", "11:00"} {
		codes := "300750.SZ,002685.SZ,300146.SZ,688027.SH,002268.SZ"
		if until != "" {
			codes = "300750.SZ"
		}
		p := url.Values{"view": {"table"}, "codes": {codes}, "fields": {strings.Join(fields, ",")}, "formulas": {string(toJSON(fx))}}
		if until != "" {
			p.Set("until", until)
		}
		v, e := screenTable(dates, day, p)
		if e != nil || v["historyError"] != nil || v["count"] != len(strings.Split(codes, ",")) {
			t.Fatal(e, v)
		}
		rawCounts := map[string]float64{}
		for _, r := range v["rows"].([]obj) {
			code := str(r["code"])
			w, e := chartPoint(dates, day, code, p)
			if e != nil {
				t.Fatal(e)
			}
			chart, e := w.series()
			if e != nil || chart.adjust != "qfq" {
				t.Fatal(e, chart.note)
			}
			last := chart.input.Len() - 1
			for _, b := range chart.bars[last-9:] {
				d := strings.ReplaceAll(b.Date, "-", "")
				bands, err := priceBands(d)
				if err != nil {
					t.Fatal(err)
				}
				i := slices.IndexFunc(bands.Items, func(row []any) bool { return row[0] == code })
				if i < 0 || b.RawClose <= 0 {
					t.Fatal("missing limit or raw price", d, code)
				}
				if b.RawClose == num(bands.Items[i][3]) {
					rawCounts[code]++
				}
			}
			t.Logf("%s %s raw hits in 10 bars = %.0f", until, code, rawCounts[code])
			for _, f := range fx {
				program, err := studies.Compile(f.Expr)
				if err != nil {
					t.Fatal(err)
				}
				want := program.EvalValues(chart.input)[last]
				if r[f.ID] == nil || !finite(want) || math.Abs(num(r[f.ID])-want) > 1e-8 {
					t.Fatalf("%s %s %s got %v chart %.10f", until, code, f.Expr, r[f.ID], want)
				}
			}
			if until != "" && (r["main_net"] != nil || r["first_seal"] != nil || r["in_zt"] != nil || r["price"] != 203.19) {
				t.Fatal(r)
			}
			t.Logf("%s %s price=%v MA20=%.6f DIF=%.8f DEA=%.8f cross=%v bottom=%v breakout=%v", until, code, r["price"], r["fx1"], r["fx2"], r["fx3"], r["fx4"], r["fx5"], r["fx6"])
		}
		p.Set("fields", "code,pct_20d,fx1,zt_count_10d,fx2")
		p.Set("formulas", `[{"id":"fx1","expr":"ma(close,20)","kind":"number"},{"id":"fx2","expr":"count(is_zt,10)","kind":"number"}]`)
		v2, e := screenTable(dates, day, p)
		if e != nil || v2["historyError"] != nil {
			t.Fatal(e, v2)
		}
		prior := v["rows"].([]obj)
		for _, r := range v2["rows"].([]obj) {
			i := slices.IndexFunc(prior, func(x obj) bool { return x["code"] == r["code"] })
			if i < 0 || math.Abs(num(prior[i]["fx1"])-num(r["fx1"])) > 1e-8 || r["pct_20d"] != prior[i]["pct_20d"] || r["zt_count_10d"] != r["fx2"] || r["fx2"] != rawCounts[str(r["code"])] {
				t.Fatal(r)
			}
		}
		before := netCalls.Load()
		p.Set("limit", "1")
		if _, e := screenTable(dates, day, p); e != nil || before != netCalls.Load() {
			t.Fatal("warm page", e)
		}
	}
}
