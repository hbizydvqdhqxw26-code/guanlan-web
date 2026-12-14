package screener

import (
	"encoding/json"
	"math"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestChartHeapThresholdKeepsRawPrecision(t *testing.T) {
	for _, ratio := range []float64{1.999, 2, 2.004} {
		bars := sourceGoldenFixtureBars(251)
		for i := range bars {
			bars[i].Amount = 1220
		}
		// Solve WMA5 / MA250 = ratio with 249 identical preceding amounts.
		bars[250].Amount = 1220 * (ratio*15*249 - 2500) / (1250 - ratio*15)
		s := NewSeriesFromBars("sh600519", bars)
		raw := s.SourceIndicators()["pvol_heap_wma5"][250]
		if math.Abs(raw-ratio) > 1e-12 {
			t.Fatalf("raw ratio = %.15g, want %.15g", raw, ratio)
		}
		row := ComputeChartSourceIndicators("sh600519", bars, SourceIndicatorOptions{})[250]
		meanRatio := (4*1220 + bars[250].Amount) / 5 / ((249*1220 + bars[250].Amount) / 250)
		if math.Abs(s.SourceIndicators()["pvol_heap_ma5"][250]-meanRatio) > 1e-12 || row.HeapMa5 == nil || *row.HeapMa5 != math.Round(meanRatio*100)/100 {
			t.Fatal("MA5 heap must retain raw precision and round only the display")
		}
		want := EvalMiss
		if ratio > 2 {
			want = EvalHit
		}
		for _, expr := range []string{"pvol_heap_wma5 > 2", "pvol_is_heap > 0"} {
			if got := compileChartFormula(t, expr).EvalAtDate(s, bars[250].Date); got != want {
				t.Fatalf("%s ratio %v: got %v want %v", expr, ratio, got, want)
			}
		}
		if row.HeapWma5 == nil || *row.HeapWma5 != 2 || row.IsHeapWma5 != (ratio > 2) {
			t.Fatalf("rounded display must preserve raw threshold state: %+v", row)
		}
	}
}

func TestPredictedVolumeIsDisplayOnlyAndSessionBounded(t *testing.T) {
	for _, tc := range []struct {
		name, stamp, day, period string
		volume                   float64
		synthetic                bool
		want                     float64
	}{
		{"open", "2026-11-30T09:30:00+08:00", "2026-11-30", "101", 1000, false, 60750},
		{"morning", "2026-11-30T10:00:00+08:00", "2026-11-30", "101", 1000, false, 7364},
		{"lunch", "2026-11-30T12:00:00+08:00", "2026-11-30", "101", 1000, false, 1976},
		{"afternoon", "2026-11-30T14:00:00+08:00", "2026-11-30", "101", 1000, false, 1328},
		{"last minute", "2026-11-30T14:59:00+08:00", "2026-11-30", "101", 1000, false, 1004},
		{"close", "2026-11-30T15:00:00+08:00", "2026-11-30", "101", 1000, false, 0},
		{"preopen", "2026-11-30T09:20:00+08:00", "2026-11-30", "101", 1000, false, 0},
		{"weekend", "2026-11-29T10:00:00+08:00", "2026-11-29", "101", 1000, false, 0},
		{"holiday", "2026-10-01T10:00:00+08:00", "2026-10-01", "101", 1000, false, 0},
		{"historical", "2026-11-30T10:00:00+08:00", "2026-11-27", "101", 1000, false, 0},
		{"zero", "2026-11-30T10:00:00+08:00", "2026-11-30", "101", 0, false, 0},
		{"missing", "2026-11-30T10:00:00+08:00", "2026-11-30", "101", math.NaN(), false, 0},
		{"weekly", "2026-11-30T10:00:00+08:00", "2026-11-30", "102", 1000, false, 0},
		{"default offline period", "2026-11-30T10:00:00+08:00", "2026-11-30", "", 1000, false, 0},
		{"synthetic", "2026-11-30T10:00:00+08:00", "2026-11-30", "101", 1000, true, 0},
		{"no clock", "", "2026-11-30", "101", 1000, false, 0},
		{"UTC day boundary", "2026-11-29T19:00:00-07:00", "2026-11-30 10:00:00", "101", 1000, false, 7364},
	} {
		t.Run(tc.name, func(t *testing.T) {
			now, _ := time.Parse(time.RFC3339, tc.stamp)
			bars := sourceGoldenFixtureBars(280)
			bars[279].Date, bars[279].Volume = tc.day, tc.volume
			before := NewSeriesFromBars("sh600519", bars).SourceIndicators()
			opts := SourceIndicatorOptions{Period: tc.period, Synthetic: tc.synthetic, Now: now, TradingDay: tc.name != "weekend" && tc.name != "holiday"}
			rows := ComputeChartSourceIndicators("sh600519", bars, opts)
			pred := rows[279].PredictedVolume
			if tc.want == 0 && pred != nil || tc.want != 0 && (pred == nil || *pred != tc.want) {
				t.Fatalf("prediction %v want %v", pred, tc.want)
			}
			for _, row := range rows[:279] {
				if row.PredictedVolume != nil {
					t.Fatal("predicted a historical row")
				}
			}
			if bars[279].Volume != tc.volume && !(math.IsNaN(bars[279].Volume) && math.IsNaN(tc.volume)) {
				t.Fatal("mutated real volume")
			}
			opts.Now = time.Time{}
			rows[279].PredictedVolume = nil
			if !reflect.DeepEqual(rows, ComputeChartSourceIndicators("sh600519", bars, opts)) {
				t.Fatal("prediction changed indicator output")
			}
			after := NewSeriesFromBars("sh600519", bars).SourceIndicators()
			for name, values := range before {
				for i, v := range values {
					if v != after[name][i] && !(math.IsNaN(v) && math.IsNaN(after[name][i])) {
						t.Fatalf("prediction changed %s bar %d", name, i)
					}
				}
			}
		})
	}
}

func TestChartWeakRecMatchesSharedWarmup(t *testing.T) {
	bars := sourceGoldenFixtureBars(280)
	// Death cross at 11, recovery at 15: MA20 is still warming.
	for i := range 20 {
		price := 100.0
		if i >= 10 && i < 15 {
			price = 90
		}
		if i >= 15 {
			price = 110
		}
		bars[i].Open, bars[i].High, bars[i].Low, bars[i].Close = price-1, price+1, price-2, price
	}
	calc := NewSeriesFromBars("sh600519", bars).SourceIndicators()
	for i, row := range ComputeChartSourceIndicators("sh600519", bars, SourceIndicatorOptions{}) {
		if row.WeakRec != (calc["td_weak_rec"][i] == 1) {
			t.Fatalf("bar %d weakRec %v differs from shared %v", i, row.WeakRec, calc["td_weak_rec"][i])
		}
	}
}

func TestChartIndexBoardIndependentStudies(t *testing.T) {
	bars := sourceGoldenFixtureBars(280)
	stock := ComputeChartSourceIndicators("sh600519", bars, SourceIndicatorOptions{})
	for _, basis := range []string{"index", "board"} {
		for _, period := range []string{"101", "102"} {
			rows := ComputeChartSourceIndicators("test", bars, SourceIndicatorOptions{PriceBasis: basis, Period: period})
			for i, row := range rows {
				ref := stock[i]
				if row.IsYellow != ref.IsYellow || row.YellowOut != ref.YellowOut || row.IsOrange != ref.IsOrange || row.BottomRec != ref.BottomRec || row.OrangeToRec != ref.OrangeToRec || row.BottomConfirm != ref.BottomConfirm || row.WeakRec != ref.WeakRec || row.TDText != ref.TDText {
					t.Fatalf("%s/%s bar %d lost TD signal", basis, period, i)
				}
				if row.BoxUpper != nil || row.BoxLower != nil || row.BoxWidthPct != nil || row.VolRatio5 != nil || row.FrozenUpper != nil || row.IsFlat || row.IsTight || row.IsBreakout || row.IsResonance || row.BoxText != "—" {
					t.Fatalf("%s/%s bar %d retained stock boxZ", basis, period, i)
				}
				for _, mark := range []string{"黄转出", "底确认"} {
					if slices.Contains(row.Marks, mark) != slices.Contains(ref.Marks, mark) {
						t.Fatalf("lost TD mark %s", mark)
					}
				}
				if slices.Contains(row.Marks, "◆共振") || slices.Contains(row.Marks, "☆突破") {
					t.Fatal("retained box marks")
				}
				if row.IsVolYinY != ref.IsVolYinY || row.VolCode != ref.VolCode {
					t.Fatal("lost yellow volume state")
				}
				if !reflect.DeepEqual(row.Xys0, ref.Xys0) || !reflect.DeepEqual(row.Xys1, ref.Xys1) || !reflect.DeepEqual(row.Xys2, ref.Xys2) || row.FishGold != ref.FishGold || strings.Split(row.FishText, "·")[0] != strings.Split(ref.FishText, "·")[0] {
					t.Fatalf("%s/%s bar %d lost fish momentum: %s", basis, period, i, row.FishText)
				}
				if row.Cys13 != nil || row.Xyshsl != nil || row.FishLevel != 0 || row.CysStatus != "not-applicable" || row.FishTierStatus != "not-applicable" || strings.Contains(row.FishText, "CYS13") || isFishTierLabel(strings.Split(row.FishText, "·")[len(strings.Split(row.FishText, "·"))-1]) {
					t.Fatalf("%s/%s retained stock cost/tier", basis, period)
				}
			}
		}
	}
}

func TestChartLiangWangCoverage(t *testing.T) {
	bars := sourceGoldenFixtureBars(505)
	for i := range bars {
		bars[i].Volume = 100
		bars[i].Amount = 10000
	}
	for _, tc := range []struct {
		name      string
		period    string
		synthetic bool
		gap       int
		index     int
		want      string
	}{
		{"short", "101", false, -1, 20, "warming"},
		{"full", "101", false, -1, 249, "ok"},
		{"current missing", "101", false, 249, 249, "missing"},
		{"window gap", "101", false, 10, 249, "missing"},
		{"gap recovered", "101", false, 10, 260, "ok"},
		{"weekly", "102", false, -1, 249, "not-applicable"},
		{"monthly", "103", false, -1, 249, "not-applicable"},
		{"minute", "5", false, -1, 249, "not-applicable"},
		{"synthetic", "101", true, -1, 249, "not-applicable"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			input := slices.Clone(bars)
			if tc.gap >= 0 {
				input[tc.gap].Amount = math.NaN()
			}
			row := ComputeChartSourceIndicators("sh600519", input, SourceIndicatorOptions{Period: tc.period, Synthetic: tc.synthetic})[tc.index]
			data, _ := json.Marshal(row)
			var fields map[string]any
			_ = json.Unmarshal(data, &fields)
			if fields["liangWangStatus"] != tc.want {
				t.Fatalf("status = %v want %s", fields["liangWangStatus"], tc.want)
			}
		})
	}
	row := guardChartNonDaily(SourceIndicatorRow{IsLiangWang: true, VolText: "五倍量涨·250 日量王·量王·AMO新高"}, false)
	if row.IsLiangWang || strings.Contains(row.VolText, "量王") {
		t.Fatalf("non daily retained king: %+v", row)
	}
}

func TestFieldGlossaryPreservesEnhancedSubtermsAndStudyCaveat(t *testing.T) {
	for _, id := range []string{"td_bottom_confirm", "td_weak_rec", "fish_gold"} {
		f, ok := FieldByID(id)
		if !ok || f.Glossary == nil {
			t.Fatalf("missing %s glossary", id)
		}
		g, ok := TermGlossaryLookup(id)
		if !ok || f.Glossary.Origin != GlossaryOriginEnhanced || f.Glossary.Summary != g.Summary || f.Glossary.FormulaHint != g.FormulaHint || f.Glossary.Caveat == "" || len(f.Glossary.LegendGuide) == 0 {
			t.Fatalf("%s lost subterm or group caveat: %+v", id, f.Glossary)
		}
	}
}

func TestChartMaskKeepsSharedCandles(t *testing.T) {
	bars := sourceGoldenFixtureBars(60)
	bars[15].Date = bars[14].Date
	bars[15].HasAvgPrice, bars[15].AvgPrice = true, 15.
	input := NewSeriesFromBars("test", bars)
	first, duplicate := input.Open[0], input.Close[15]
	rows := input.ChartSourceIndicators(SourceIndicatorOptions{PriceBasis: "provider-qfq", VerifiedFrom: 10, VerifiedEnd: 55})
	if len(rows) != 60 || input.Open[0] != first || input.Close[15] != duplicate || input.avgPrice[15] != 15 || input.MarketGap != nil {
		t.Fatal("source study changed the shared candle input")
	}
}
