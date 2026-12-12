package screener

import (
	"math"
	"slices"
	"testing"
)

func TestFormulaPrefixParity(t *testing.T) {
	s := goldenSeries(readExtendedChartGolden(t).Bars)
	custom := customTestSpec()
	custom.Outputs[0].Expression = "ema(close,12)+macd_hist(12,26,9)"
	c := mustCompileCustom(t, custom)
	cv := EvalCustomIndicator(c, s, -1).Series[0].Values
	for _, end := range []int{18, 57, 109, 279} {
		w := s.CausalWindow(s.Dates[end], 5)
		a := EvalCustomIndicator(c, w, -1).Series[0].Values
		if len(a) != 5 || !slices.EqualFunc(a, cv[end-4:end+1], func(a, b *float64) bool { return a == nil && b == nil || a != nil && b != nil && *a == *b }) {
			t.Fatal("custom window mismatch", end)
		}
		y := w.SourceIndicators()["fish_xys0"]
		z := s.SourceIndicators()["fish_xys0"]
		if !slices.EqualFunc(y, z[end-4:end+1], func(a, b float64) bool { return a == b || math.IsNaN(a) && math.IsNaN(b) }) {
			t.Fatal("source window mismatch", end)
		}
	}
	for _, expr := range []string{"ema(close,12)", "macd_dif(12,26)", "macd_dea(12,26,9)", "macd_hist(12,26,9)", "kdj_k(9,3,3)", "atr(14)", "rsi(6)", "sar()", "cross(ema(close,12),ema(close,26))", "fish_xys0", "boxz_upper", "td_yellow", custom.Outputs[0].Expression} {
		p, e := Compile(expr)
		if e != nil {
			t.Fatal(e)
		}
		full, e := EvalExpr(expr, s)
		if e != nil {
			t.Fatal(e)
		}
		n, exact, flips := 0, 0, 0
		for i, v := range full {
			value, k := p.EvalValueAtDate(s, s.Dates[i])
			if k != finite(v) || k && math.Abs(v-value) > 1e-8*math.Max(1, math.Abs(v)) {
				n++
			}
			if k != finite(v) || k && v != value {
				exact++
			}
			if expr == custom.Outputs[0].Expression {
				got := EvalCustomIndicator(c, s, i).Series[0].Values[i]
				if (cv[i] == nil) != (got == nil) || got != nil && (*cv[i] != *got || *got != v) {
					t.Fatal("custom", i)
				}
			}
			if i%19 == 0 {
				cut := s.WindowEndingAt(i, 12)
				got, _ := EvalExpr(expr, cut)
				if !slices.EqualFunc(got, full[i+1-len(got):i+1], func(x, y float64) bool { return x == y || math.IsNaN(x) && math.IsNaN(y) }) {
					flips++
				}
			}
		}
		t.Logf("%s n=%d mismatch=%d nonidentical=%d window=%d", expr, len(full), n, exact, flips)
		if n+exact+flips > 0 {
			t.Fail()
		}
	}
}
