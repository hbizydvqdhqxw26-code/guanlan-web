package screener

import (
	"fmt"
	"math"
	"testing"
)

func TestWindowBoundsAndLatest(t *testing.T) {
	s := &Series{Dates: []string{"a", "b", "c", "d", "e"}, Close: []float64{1, 1, math.NaN(), 0, 0}}
	for expr, want := range map[string]float64{"count(close,5)": math.NaN(), "count(close,5)>=2": 1, "count(close,5)>=3": math.NaN(), "count(close,5)>=4": 0, "4>count(close,5)": 1, "every(close,5)": 0, "exist(close,5)": 1, "barslast(close)": math.NaN()} {
		p, err := Compile(expr)
		if err != nil {
			t.Fatal(err)
		}
		a := p.EvalValues(s)[4]
		plot, _, _ := p.EvalPlot(s)
		if !(a == want && plot[4] == want || math.IsNaN(want) && math.IsNaN(a) && math.IsNaN(plot[4])) {
			t.Error(expr, a, plot)
		}
		w := p.Signals(s, true)[0]
		if w.Complete || w.LatestCertain || w.Count != 2 || w.Latest != "b" || *w.Distance != 3 {
			t.Fatal(w)
		}
	}
	s.Close[2] = 0
	s.Close[4] = 1
	p, _ := Compile("exist(close,2)")
	if w := p.Signals(s, true)[0]; !w.Forming || !w.LatestCertain || !w.Complete {
		t.Fatal(w)
	}
	s.CompletedWindows = true
	if hit, known := p.EvalLast(s); hit || !known {
		t.Fatal("provisional candle counted")
	}
	if w := p.Signals(s, true)[0]; w.End != "d" || w.Count != 0 {
		t.Fatal(w)
	}
}
func TestMACDRevisionFromCompletedState(t *testing.T) {
	for _, k := range []MACDParams{{12, 26, 9}, {3, 7, 4}, {6, 13, 5}} {
		var state MACDState
		var prices []float64
		for i := range 120 {
			v := 100 + math.Sin(float64(i))*5
			if i == 0 || i == 105 {
				v = math.NaN()
			}
			for j := range 21 {
				price := v + float64(j)
				copy := state
				a := copy.Step(k, price)
				x, y, z := calcMACD(append(prices, price), k[0], k[1], k[2])
				for l, w := range []float64{x[i], y[i], z[i]} {
					if a[l] != w && !(math.IsNaN(w) && math.IsNaN(a[l])) {
						t.Fatal(i, j, k, a, w)
					}
				}
			}
			prices = append(prices, v)
			state.Step(k, v)
		}
		if !state.Poisoned || state.Valid != 104 {
			t.Fatal(fmt.Sprint(state))
		}
	}
}

func TestSignalComparisonEvidence(t *testing.T) {
	s := &Series{Dates: []string{"a", "b", "c"}, Close: []float64{2, 4, math.NaN()}, CompletedWindows: true}
	p, e := Compile("exist(close>3,2) and close>ma(close,2)")
	if e != nil {
		t.Fatal(e)
	}
	v := p.Signals(s, true)[0]
	if v.Latest != "b" || *v.Distance != 0 || v.Forming || len(v.Comparisons) != 1 || v.Comparisons[0].Hit != nil || v.Comparisons[0].Left != nil {
		t.Fatal(v)
	}
	s.Close[2] = 8
	c := p.Signals(s, true)[0].Comparisons[0]
	if *c.Left != 8 || *c.Right != 6 || !*c.Hit {
		t.Fatal(c)
	}
}
