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

func oneFormula(expr, kind string) string {
	return string(toJSON([]tableFormula{{ID: "fx1", Expr: expr, Kind: kind}}))
}

func TestScreenFunctionsAndValidation(t *testing.T) {
	old := dir
	dir = t.TempDir()
	defer func() { dir = old }()
	spec := studies.CustomIndicatorSpec{ID: "scan_demo", Name: "样本", Abbr: "DEMO", Kind: "pane", Glossary: studies.TermGlossary{Summary: "测试"},
		Outputs: []studies.CustomIndicatorOutput{{Key: "signal", Label: "上穿", Type: "marker", Expression: "cross(close,ma(close,2))"}}}
	if err := os.WriteFile(filepath.Join(dir, "chart-indicators.json"), toJSON([]studies.CustomIndicatorSpec{spec}), 0600); err != nil {
		t.Fatal(err)
	}
	before := netCalls.Load()
	result, err := query("screen", url.Values{"view": {"functions"}})
	if err != nil {
		t.Fatal(err)
	}
	items := result.(obj)["items"].([]formulaExample)
	seen := map[string]bool{}
	for _, v := range items {
		if seen[v.Expr] {
			t.Error("duplicate", v)
		}
		seen[v.Expr] = true
		if _, err := query("screen", url.Values{"view": {"validate"}, "formulas": {oneFormula(v.Expr, "number")}}); err != nil {
			t.Error(v, err)
		}
	}
	for _, expr := range []string{"custom.scan_demo.signal", "td_bottom_confirm", "boxz_breakout", "ma(close,10)", "is_zt", "macd_dif(12,26)", "atr(14)"} {
		if !seen[expr] {
			t.Error("missing", expr)
		}
	}
	for _, expr := range []string{"ref(pe_ttm, 1)", "custom.scan_demo.missing", "ma(close,)", "rho(close)", "roe > 10"} {
		if _, err := formulaInfo(oneFormula(expr, "bool")); err == nil {
			t.Error("invalid accepted", expr)
		}
	}
	info, e := formulaInfo(oneFormula("macd_dif() > macd_dea() and exist(is_zt,10)", "bool"))
	if e != nil || info["recursive"] != true || info["eventBars"] != 10 || !slices.Contains(info["inputs"].([]string), "close") {
		t.Fatal(info, e)
	}
	info, e = formulaInfo(oneFormula("ref(ma(volume,5),1)", "number"))
	if e != nil || info["bars"] != 6 || info["recursive"] != false || !slices.Equal(info["inputs"].([]string), []string{"volume"}) {
		t.Fatal(info, e)
	}
	bars := []studies.BarInput{{Close: 10}, {Close: 9}, {Close: 11}, {Close: 10}}
	data := chartSeries{input: studies.NewSeriesFromBars(sectionCode, bars), adjust: "qfq"}
	plot, note := screenPlot(chartWindow{period: "101"}, data, 0, oneFormula("custom.scan_demo.signal", "bool"), "")
	if plot == nil || note != "" {
		t.Fatal(note)
	}
	hit := plot.Series[len(plot.Series)-1].Values
	if hit[0] != nil || hit[2] == nil || *hit[2] != 1 || hit[3] == nil || *hit[3] != 0 {
		t.Fatalf("custom %s", toJSON(hit))
	}
	program, err := studies.CompileWithCustom("count(custom.scan_demo.signal,2)", []studies.CustomIndicatorSpec{spec})
	if err != nil {
		t.Fatal(err)
	}
	if v := program.EvalValues(data.input); v[3] != 1 {
		t.Fatalf("miss must be a known zero: %v", v)
	}
	custom, err := studies.CompileCustomIndicator(spec)
	if err != nil {
		t.Fatal(err)
	}
	drawn := studies.EvalCustomIndicator(custom, data.input, -1).Series[0].Values
	if drawn[2] == nil || drawn[3] != nil {
		t.Fatal("rendered non-hit marker")
	}
	if netCalls.Load() != before {
		t.Fatal("validation requested upstream")
	}
	t.Log(len(items), "executable catalog entries")
}

func TestScreenPlotAndEvidence(t *testing.T) {
	_, w := sectionFixture(t, "")
	data, e := w.series()
	if e != nil {
		t.Fatal(e)
	}
	for _, expr := range []string{"close > ma(close,10)", "cross(macd_dif(),macd_dea())", "cross_down(close,ma(close,2))", "ema(close,3) > ma(close,5)"} {
		raw := oneFormula(expr, "bool")
		plan, err := planFormula(raw)
		if err != nil {
			t.Fatal(err)
		}
		values := plan.formulas[0].program.EvalValues(data.input)
		plot, note := screenPlot(w, data, 2, raw, `{"field":"fx1","eq":false}`)
		if plot == nil || note != "" || len(plot.Series) != 3 {
			t.Fatal(note, expr)
		}
		for i, bit := range plot.Series[2].Values {
			x := values[i+2]
			if math.IsNaN(x) != (bit == nil) || bit != nil && (*bit == 1) != (x == 0) {
				t.Fatal(expr, i, x, bit)
			}
		}
	}
	plot, msg := screenPlot(w, data, 28, oneFormula("close", "number"), `{"field":"fx1","min":102.75,"strict":true}`)
	if plot == nil || msg != "" || *plot.Series[1].Values[0] != 0 || *plot.Series[1].Values[1] != 1 {
		t.Fatal(msg)
	}
	for _, expr := range []string{"pe_ttm>2", "ma(close,)"} {
		if plot, note := screenPlot(w, data, 0, oneFormula(expr, "bool"), ""); plot != nil || note == "" {
			t.Fatal(expr, note)
		}
	}
	bad := w
	bad.period = "102"
	if plot, note := screenPlot(bad, data, 0, oneFormula("close", "number"), ""); plot != nil || !strings.Contains(note, "日 K") {
		t.Fatal(note)
	}
	s, err := parseTableRequest(url.Values{"where": {`{"any":[{"all":[{"field":"price","min":10}]},{"all":[{"field":"opened","eq":true},{"field":"is_st","eq":false}]}]}`}})
	if err != nil {
		t.Fatal(err)
	}
	row := &securityRow{extra: obj{"opened": false}}
	row.Close = 10
	var proof [][]any
	if s.matchWithProof(row, &proof) != studies.EvalHit || len(proof) != 3 || proof[1][1] != "不满足" || proof[1][2] != false || proof[2][1] != "未知" || proof[2][2] != nil {
		t.Fatal(proof)
	}
	row.Close = 9
	proof = nil
	if s.matchWithProof(row, &proof) != studies.EvalMiss {
		t.Fatal("false AND unknown")
	}
}

func TestScreenChartEventLimits(t *testing.T) {
	src := identitySample(t, sectionDays[0])
	src["stk_limit"] = table{Items: [][]any{
		{sectionCode, "20261208", 10., 11., 9.}, {sectionCode, "20261209", 10., 11., 9.},
		{sectionCode, "20261210", 10., 11., 9.}, {sectionCode, "20261210", 10., 12., 9.},
		{"000001.SZ", "20261211", 10., 11., 9.},
	}}
	bars := []studies.BarInput{
		{Date: "2026-12-08", RawHigh: 11, RawClose: 11, Close: 5.5},
		{Date: "2026-12-09", RawHigh: 11, RawClose: 10, Close: 5},
		{Date: "2026-12-10", RawHigh: 11, RawClose: 11, Close: 5.5},
		{Date: "2026-12-11", RawHigh: 11, RawClose: 11, Close: 5.5},
	}
	data := chartSeries{input: studies.NewSeriesFromBars(sectionCode, bars), bars: bars, adjust: "qfq"}
	w := chartWindow{period: "101", adjust: "qfq", day: "20261211", code: sectionCode}
	before := netCalls.Load()
	for range 2 {
		plot, note := screenPlot(w, data, 0, oneFormula("is_zt", "bool"), "")
		if plot == nil || !strings.Contains(note, "2 根") {
			t.Fatal(note)
		}
		hits := plot.Series[1].Values
		if hits[0] == nil || *hits[0] != 1 || hits[1] == nil || *hits[1] != 0 || hits[2] != nil || hits[3] != nil {
			t.Fatalf("signals %s", toJSON(hits))
		}
		if !math.IsNaN(data.input.IsZT[0]) {
			t.Fatal("mutated shared series")
		}
	}
	if n := netCalls.Load() - before; n != 1 {
		t.Fatal("expected a single interval", n)
	}
}
