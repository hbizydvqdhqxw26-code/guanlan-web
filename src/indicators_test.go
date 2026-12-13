package main

import (
	studies "guanlanweb/studies"
	"math"
	"testing"
)

func TestBreadthWithoutPool(t *testing.T) {
	sample := func() dayData {
		return dayData{
			Rows: []quote{
				{Code: "300750.SZ", Close: 12, High: 12, NoPct: true},
				{Code: "000001.SZ", Close: 10.8, High: 11, Pct: 8},
				{Code: "920113.BJ", Close: 44.07, High: 50.12, Pct: 35.5166},
			},
			ByCode: map[string]int{"300750.SZ": 0, "000001.SZ": 1, "920113.BJ": 2},
		}
	}
	d := sample()
	d.summarizeDay(table{Items: [][]any{
		{"300750.SZ", "20261211", nil, 12., 8.},
		{"000001.SZ", "20261211", 10., 11., 9.},
		{"920113.BJ", "20261211", 32.52, 99999.99, 0.},
	}})
	bins := d.Summary["bins"].([]BreadthBin)
	if len(bins) != 11 || bins[0].Count != 1 || bins[1].Count != 1 || bins[10].Count != 0 ||
		d.Summary["binSample"] != 2 || d.Summary["up"] != 2 || d.Rows[0].Pool != "" || d.Rows[0].view()["level"] != nil || d.Rows[2].Bin != "" {
		t.Fatal(d.Summary, d.Rows)
	}
	for _, b := range bins {
		rows, err := sampleMembers(d.Rows, "bin."+b.Key)
		if err != nil || len(rows) != b.Count {
			t.Fatal(b, rows, err)
		}
	}
	empty := sample()
	empty.summarizeDay(table{})
	f := frame{rows: empty.Rows, stats: empty.Summary}
	if _, err := f.members("bin.limit_up"); err == nil || len(f.stats["bins"].([]BreadthBin)) != 0 || f.stats["up"] != 2 {
		t.Fatal(f.stats, err)
	}
}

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
