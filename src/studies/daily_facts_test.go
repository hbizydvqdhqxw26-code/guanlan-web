package screener

import (
	"math"
	"testing"
)

func TestTradeAndChartPrices(t *testing.T) {
	s := NewSeriesFromBars("stock", []BarInput{
		{Close: 8, RawClose: 8, PrevClose: 7},
		{Close: 11, Low: 9, High: 12, RawClose: 11, RawLow: 9, RawHigh: 12, Volume: 10, Amount: 10100, PrevClose: 10},
		{Close: 11, Low: 9, High: 12, RawClose: 11, RawLow: 9, RawHigh: 12, Volume: 10, Amount: 10100, PrevClose: math.NaN()},
	})
	if prev := sourcePreClose(s, 2); !math.IsNaN(prev) {
		t.Fatal("previous bar used as a trading reference", prev)
	}
	if got := evalIdent("pct", s); got[1] != Pct(11, 10) || !math.IsNaN(got[2]) {
		t.Fatal(got)
	}
	if got := evalIdent("amplitude", s); got[1] != 30 || !math.IsNaN(got[2]) {
		t.Fatal(got)
	}
	if got := evalIdent("vwap", s); got[1] != 10.1 || got[2] != 10.1 {
		t.Fatal(got)
	}
	if got := chartVWAP(s, 1); math.Abs(got[1]-32./3) > 1e-12 {
		t.Fatal(got)
	}
	if _, ok := TradeAverage(math.NaN(), 100); ok {
		t.Fatal("missing amount in average")
	}
}
