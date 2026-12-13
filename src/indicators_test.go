package main

import (
	studies "guanlanweb/studies"
	"math"
	"testing"
)

func TestBounds(t *testing.T) {
	for i, x := range []float64{10, 7.01, 7, 5, 2, 0, -2, -5, -7, -7.01, -10} {
		if got := msBreadthBinIndex(x, i == 0, i == 10); got != i {
			t.Errorf("%v => %d", x, got)
		}
	}
	if _, ok := studies.CalcDailyVWAP(1, 0, 9, 11); ok {
		t.Fatal("no volume")
	}
	if price, ok := studies.CalcDailyVWAP(11233335270.52, 551603.11, 197.8, 207.48); !ok || round(price, 3) != 203.649 {
		t.Fatal("amount/volume units", price)
	}
	if _, ok := studies.CalcDailyVWAP(11233335.27, 551603.11, 197.8, 207.48); ok {
		t.Fatal("thousands used as yuan")
	}
	ma, err := studies.EvalExpr("ma(close,5)", &studies.Series{Close: []float64{198.8, 206.34}})
	if err != nil || !math.IsNaN(ma[1]) {
		t.Fatal("early moving average")
	}
}
