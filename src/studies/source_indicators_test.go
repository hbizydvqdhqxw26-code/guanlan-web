package screener

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

type chartGoldenBar struct {
	Open, High, Low, Close             float64
	RawOpen, RawHigh, RawLow, RawClose float64
	PreClose                           float64
	Volume, Amount, Turnover           *float64
	AvgPrice                           *float64
}

type chartGoldenVectors struct {
	Bars     []chartGoldenBar
	Extended map[string][]*float64
}

func sourceGoldenFixtureBars(count int) []BarInput {
	out := make([]BarInput, count)
	previous := 1000
	for i := range count {
		var delta int
		switch {
		case i < 15:
			delta = -2
		case i < 40:
			if i%2 == 1 {
				delta = 2
			} else {
				delta = -2
			}
		case i == 40:
			delta = 45
		case i < 85:
			delta = 14
		case i < 110:
			delta = -17
		case i == 110:
			delta = 35
		case i < 140:
			if i%2 == 1 || i == 134 {
				delta = 7
			} else {
				delta = -5
			}
		case i < 167:
			delta = 17
		case i < 198:
			delta = -9
		case i < 223:
			delta = 24
		case i < 245:
			if i%2 == 1 {
				delta = 1
			} else {
				delta = -1
			}
		case i == 245:
			delta = 55
		case i < 262:
			delta = 18
		case i%5 < 3:
			delta = -7
		default:
			delta = 9
		}
		closeInt := previous + delta
		openInt := previous + delta/4
		if i == 45 || i == 134 {
			openInt = closeInt + 7
		}
		highInt := max(openInt, closeInt) + 8
		lowInt := min(openInt, closeInt) - 8
		onePrice := i == 31
		rawFactor := 1.0
		if i < 134 {
			rawFactor = 2.0
		}
		vol := math.NaN()
		if i != 6 {
			mult := 1.0
			switch {
			case i == 40:
				mult = 4
			case i == 245:
				mult = 12
			case i > 245 && i < 264:
				mult = 5
			case i == 84 || i == 110:
				mult = 3
			case i == 85:
				mult = 6
			}
			vol = float64(1000+(i%5)*40) * mult
		}
		turnover := math.NaN()
		switch {
		case i == 20:
			turnover = math.NaN()
		case i < 120:
			turnover = 7.5
		case i < 168:
			turnover = 4.8
		case i < 223:
			turnover = 2.9
		default:
			turnover = 2.05
		}
		amt := math.NaN()
		if i != 3 && finite(vol) {
			amt = vol * float64(closeInt-3) * rawFactor
		}
		rawClose := float64(closeInt) * rawFactor / 100
		adjustedClose := float64(closeInt) / 100
		if i == 134 {
			adjustedClose = float64(closeInt+8) / 100
		}
		adjOpen := float64(openInt) / 100
		adjHigh := float64(highInt) / 100
		adjLow := float64(lowInt) / 100
		rawOpen := float64(openInt) * rawFactor / 100
		rawHigh := float64(highInt) * rawFactor / 100
		rawLow := float64(lowInt) * rawFactor / 100
		if onePrice {
			adjOpen, adjHigh, adjLow = float64(closeInt)/100, float64(closeInt)/100, float64(closeInt)/100
			rawOpen, rawHigh, rawLow = rawClose, rawClose, rawClose
		} else if i == 134 {
			adjOpen = float64(closeInt-7) / 100
		}
		avgPrice := math.NaN()
		if finite(amt) && finite(vol) && vol > 0 {
			avgPrice = (amt / (100 * vol)) * (adjustedClose / rawClose)
		}
		out[i] = BarInput{
			Date:        time.Date(2024, 1, 1+i, 0, 0, 0, 0, time.UTC).Format(time.DateOnly),
			Open:        adjOpen,
			High:        adjHigh,
			Low:         adjLow,
			Close:       adjustedClose,
			RawOpen:     rawOpen,
			RawHigh:     rawHigh,
			RawLow:      rawLow,
			RawClose:    rawClose,
			PrevClose:   float64(previous) * rawFactor / 100,
			Volume:      vol,
			Amount:      amt,
			Turnover:    turnover,
			AvgPrice:    avgPrice,
			HasAvgPrice: true,
		}
		previous = closeInt
	}
	return out
}

func readExtendedChartGolden(t *testing.T) chartGoldenVectors {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("testdata", "extended_indicators.json"))
	if err != nil {
		t.Fatal(err)
	}
	var golden chartGoldenVectors
	if err := json.Unmarshal(data, &golden); err != nil {
		t.Fatal(err)
	}
	if len(golden.Bars) != 280 || len(golden.Extended) != 2*len(chartStudies)-1 {
		t.Fatal("incomplete TypeScript extended golden oracle")
	}
	return golden
}

func goldenSeries(bars []chartGoldenBar) *Series {
	s := &Series{}
	for i, b := range bars {
		s.Dates = append(s.Dates, time.Date(2024, 1, 1+i, 0, 0, 0, 0, time.UTC).Format(time.DateOnly))
		s.Open, s.High = append(s.Open, b.Open), append(s.High, b.High)
		s.Low, s.Close = append(s.Low, b.Low), append(s.Close, b.Close)
		s.rawOpen, s.rawHigh = append(s.rawOpen, b.RawOpen), append(s.rawHigh, b.RawHigh)
		s.rawLow, s.rawClose = append(s.rawLow, b.RawLow), append(s.rawClose, b.RawClose)
		s.rawPrevClose = append(s.rawPrevClose, b.PreClose)
		s.Volume = append(s.Volume, ptrNonNegOrNaN(b.Volume))
		s.Amount = append(s.Amount, ptrNonNegOrNaN(b.Amount))
		s.Turnover = append(s.Turnover, ptrNonNegOrNaN(b.Turnover))
	}
	return s
}

func compileChartFormula(t *testing.T, expr string) *Program {
	t.Helper()
	p, err := Compile(expr)
	if err != nil {
		t.Fatalf("Compile(%q): %v", expr, err)
	}
	return p
}

func assertChartGolden(t *testing.T, name string, i int, got float64, want *float64) {
	t.Helper()
	if want == nil {
		if !math.IsNaN(got) {
			t.Fatalf("%s bar %d: got %.12g, expected missing", name, i, got)
		}
		return
	}
	if !finite(got) || math.Abs(got-*want) >= 1e-6 {
		t.Fatalf("%s bar %d: got %.12g, expected %.12g", name, i, got, *want)
	}
}

func TestSourceIndicatorsGoldenVectorsAndChartAlignment(t *testing.T) {
	bars := sourceGoldenFixtureBars(360)
	long := NewSeriesFromBars("sz300750", bars)
	short := NewSeriesFromBars("sz300750", bars[:280])
	chartRows := ComputeChartSourceIndicators("sz300750", bars, SourceIndicatorOptions{Period: "101", PriceBasis: "qfq"})
	if len(chartRows) != len(bars) {
		t.Fatalf("chartRows len=%d, want %d", len(chartRows), len(bars))
	}
	// Golden checkpoints verified against the original four-group specification.
	checkpoints := []struct {
		bar     int
		field   string
		missing bool
		want    float64
	}{
		{6, "pvol_vol_ratio1", true, 0},
		{25, "td_weak_rec", false, 1},
		{40, "boxz_breakout", false, 1},
		{40, "boxz_resonance", false, 1},
		{40, "fish_gold", false, 1},
		{72, "fish_level", false, 4},
		{85, "pvol_vol_yin_y", false, 1},
		{110, "fish_gold", false, 1},
		{134, "pvol_fake_yin", false, 1},
		{233, "td_bottom_confirm", false, 1},
		{245, "pvol_amo_new_high", false, 1},
		{245, "pvol_liang_wang", false, 1},
		{245, "fish_gold", false, 1},
		{255, "pvol_is_heap", true, 0},
		{256, "pvol_is_heap", false, 1},
		{256, "pvol_heap_wma5", false, 4.16532011725941},
	}
	calc := long.SourceIndicators()
	for _, cp := range checkpoints {
		got := calc[cp.field][cp.bar]
		if cp.missing {
			if !math.IsNaN(got) {
				t.Fatalf("bar %d %s: got %v, want NaN", cp.bar, cp.field, got)
			}
		} else if !finite(got) || math.Abs(got-cp.want) > 1e-12 {
			t.Fatalf("bar %d %s: got %v, want %v", cp.bar, cp.field, got, cp.want)
		}
	}
	// Verify chart rows match screener values and invariants on every bar.
	for i, r := range chartRows {
		if r.IsYellow && r.IsOrange {
			t.Fatalf("bar %d: isYellow and isOrange must be mutually exclusive", i)
		}
		if r.Marks == nil {
			t.Fatalf("bar %d: marks must be non-nil slice", i)
		}
	}
	if !chartRows[40].IsResonance || !chartRows[40].FishGold || chartRows[72].FishLevel != 4 ||
		chartRows[85].VolCode != "vol_yin_y" || chartRows[134].VolCode != "fake_yin" ||
		!chartRows[233].BottomConfirm || !chartRows[245].IsLiangWang || !chartRows[245].IsAmoNewHigh ||
		chartRows[255].HeapWma5 != nil || chartRows[256].HeapWma5 == nil || math.Abs(*chartRows[256].HeapWma5-4.17) > 1e-12 {
		t.Fatalf("chart row checkpoints diverged from screener golden values")
	}
	for name := range sourceRequiredBars {
		t.Run(name, func(t *testing.T) {
			p := compileChartFormula(t, name)
			if p.UsesSnapshot() {
				t.Fatal("source study must support historical evaluation")
			}
			for i, want := range evalNode(p.root, short) {
				date := short.Dates[i]
				got, known := p.EvalValueAtDate(short, date)
				if known != finite(want) || known && got != want {
					t.Fatalf("date %s: got %v/%t, expected %v", date, got, known, want)
				}
			}
		})
	}
	if !compileChartFormula(t, "fish_xyshsl + fish_big_fish").UsesShareCapital() ||
		compileChartFormula(t, "fish_cys13 + pvol_heap_wma5").UsesShareCapital() {
		t.Fatal("source studies must request capital only when they consume turnover")
	}
}

func TestSourceIndicatorsEveryPrefix(t *testing.T) {
	bars := sourceGoldenFixtureBars(280)
	full := computeSourceIndicators(NewSeriesFromBars("sz300750", bars))
	fullChart := ComputeChartSourceIndicators("sz300750", bars, SourceIndicatorOptions{Period: "101", PriceBasis: "qfq"})
	for end := range bars {
		prefix := computeSourceIndicators(NewSeriesFromBars("sz300750", bars[:end+1]))
		for name, values := range prefix {
			got, want := values[end], full[name][end]
			if got != want && !(math.IsNaN(got) && math.IsNaN(want)) {
				t.Fatalf("%s bar %d: prefix %.17g, full %.17g", name, end, got, want)
			}
		}
		if end == 25 || end == 40 || end == 85 || end == 134 || end == 233 || end == 256 {
			subChart := ComputeChartSourceIndicators("sz300750", bars[:end+1], SourceIndicatorOptions{Period: "101", PriceBasis: "qfq"})
			gotJSON, _ := json.Marshal(subChart[end])
			wantJSON, _ := json.Marshal(fullChart[end])
			if string(gotJSON) != string(wantJSON) {
				t.Fatalf("chart row prefix bar %d diverged:\ngot:  %s\nwant: %s", end, gotJSON, wantJSON)
			}
		}
	}
}

func TestComputeChartSourceIndicatorsGuardsAndAvgPriceGap(t *testing.T) {
	// 1. CYS avgPrice gap disconnects numerator & denominator and tracks cysEstimated.
	nan := math.NaN()
	cysBars := []BarInput{
		{Date: "2025-01-02", Open: 8, High: 12, Low: 8, Close: 10, Volume: 200, Amount: 200000, Turnover: 1, AvgPrice: 9, HasAvgPrice: true, AvgPriceEstimated: true},
		{Date: "2025-01-03", Open: 8, High: 12, Low: 8, Close: 10, Volume: 10000, Amount: 200000, Turnover: 1, AvgPrice: nan, HasAvgPrice: true},
		{Date: "2025-01-06", Open: 8, High: 12, Low: 8, Close: 10, Volume: 200, Amount: 200000, Turnover: 1, AvgPrice: 9, HasAvgPrice: true},
	}
	cysRows := ComputeChartSourceIndicators("sz300750", cysBars, SourceIndicatorOptions{Period: "101", PriceBasis: "qfq"})
	if cysRows[0].Cys13 == nil || math.Abs(*cysRows[0].Cys13-11.11) > 1e-9 || !cysRows[0].CysEstimated ||
		cysRows[1].Cys13 != nil || cysRows[1].CysStatus != "missing" || cysRows[1].CysEstimated ||
		cysRows[2].Cys13 == nil || math.Abs(*cysRows[2].Cys13-11.11) > 1e-9 || !cysRows[2].CysEstimated {
		t.Fatalf("unexpected CYS avgPrice behavior: %+v", cysRows)
	}

	// 2. Unverified provider-qfq prefix does not contaminate verified suffix price studies,
	//    while amount-based WMA5 heap still warms across the full history.
	fullBars := sourceGoldenFixtureBars(265)
	const start = 24
	fenced := ComputeChartSourceIndicators("sz300750", fullBars, SourceIndicatorOptions{
		Period: "101", PriceBasis: "provider-qfq", VerifiedFrom: start, VerifiedEnd: len(fullBars),
	})
	suffix := ComputeChartSourceIndicators("sz300750", fullBars[start:], SourceIndicatorOptions{
		Period: "101", PriceBasis: "provider-qfq",
	})
	allQfq := ComputeChartSourceIndicators("sz300750", fullBars, SourceIndicatorOptions{
		Period: "101", PriceBasis: "qfq",
	})
	if fenced[start-1].Cys13 != nil || fenced[start-1].FishText != "该段前复权未核验" {
		t.Fatalf("unverified prefix row not fenced: %+v", fenced[start-1])
	}
	for i := range suffix {
		a, b := fenced[start+i], suffix[i]
		if a.TDText != b.TDText || a.BoxText != b.BoxText || (a.Cys13 == nil) != (b.Cys13 == nil) {
			t.Fatalf("fenced suffix bar %d diverged from clean suffix", i)
		}
	}
	if fenced[len(fenced)-1].HeapWma5 == nil || allQfq[len(allQfq)-1].HeapWma5 == nil ||
		*fenced[len(fenced)-1].HeapWma5 != *allQfq[len(allQfq)-1].HeapWma5 {
		t.Fatalf("WMA5 heap should remain independent of QFQ price fence")
	}

	// 3. Weekly period guard suppresses fish tiers & WMA5 heap while preserving XYS momentum.
	weekly := ComputeChartSourceIndicators("sz300750", fullBars, SourceIndicatorOptions{Period: "102", PriceBasis: "qfq"})
	lastWk := weekly[len(weekly)-1]
	if lastWk.FishLevel != 0 || lastWk.FishTierStatus != "not-applicable" ||
		lastWk.HeapWma5 != nil || lastWk.HeapStatus != "not-applicable" ||
		lastWk.Xys1 == nil || lastWk.Xys2 == nil {
		t.Fatalf("weekly guard failed: %+v", lastWk)
	}
}

func TestSourceBoxZFrozenUpperFollowsConfirmedBreakouts(t *testing.T) {
	s := newWave2bIndicatorSeries(31)
	for i := range s.Close {
		s.High[i], s.Low[i], s.Close[i], s.Volume[i] = 101, 99, 100, 100
	}
	// A low-volume close above 101 fails to set an anchor. The later
	// confirmed breakout freezes the new rolling upper boundary of 103.
	s.High[21], s.Close[21] = 103, 102
	s.High[22], s.Close[22] = 103, 102
	s.High[23], s.Close[23], s.Volume[23] = 106, 105, 400
	s.High[24], s.Close[24] = 105, 104
	s.High[25], s.Close[25] = 104, 103
	s.High[26], s.Close[26] = 103, 102
	s.High[28], s.Close[28], s.Volume[28] = 108, 107, 500
	s.Close[29] = math.NaN()
	out := computeSourceIndicators(s)
	nan := math.NaN()
	for offset, want := range []float64{nan, nan, nan, 103, 103, 103, nan, nan, nan, nan} {
		i := 21 + offset
		got := out["boxz_frozen_upper"][i]
		prefix := computeSourceIndicators(s.sliceBars(0, i+1))["boxz_frozen_upper"][i]
		if (got != want || prefix != want) && !(math.IsNaN(want) && math.IsNaN(got) && math.IsNaN(prefix)) {
			t.Errorf("bar %d: full %v, prefix %v, want %v", i, got, prefix, want)
		}
	}
	for i, want := range map[int]float64{21: 0, 23: 1, 28: 1} {
		if got := out["boxz_breakout"][i]; got != want {
			t.Errorf("breakout at bar %d = %v, want %v", i, got, want)
		}
	}
	if got := compileChartFormula(t, "boxz_frozen_upper").RequiredBars(); got != cumulativeHistoryBars {
		t.Errorf("frozen upper required bars = %d, want %d", got, cumulativeHistoryBars)
	}
}

func TestSourceVolumeDownMultiplesKeepYinRiskFlags(t *testing.T) {
	s := &Series{
		Open:      []float64{10, 10, 9, 8},
		Close:     []float64{10, 9, 8, 8.5},
		Volume:    []float64{100, 500, 1000, 5000},
		PrevClose: []float64{math.NaN(), 10, 9, 8},
	}
	out := computeSourceIndicators(s)
	for name, want := range map[string][]float64{
		"pvol_v5_dn":   {1, 0, 0},
		"pvol_v2_dn":   {0, 1, 0},
		"pvol_v5_up":   {0, 0, 1},
		"pvol_vol_yin": {1, 1, 0},
	} {
		if got := out[name][1:]; !slices.Equal(got, want) {
			t.Errorf("%s = %v, want %v", name, got, want)
		}
	}
	s.PrevClose[1] = math.NaN()
	missing := computeSourceIndicators(s)
	if !math.IsNaN(missing["pvol_v5_dn"][1]) || missing["pvol_vol_ratio1"][1] != 5 || missing["pvol_v2_dn"][2] != 1 {
		t.Fatal("missing reference must affect only price comparisons on that bar")
	}
	sourceVolumeCodes(out, 1, 500, 100, 10, 9, 10, true)
	if out["pvol_v5_dn"][1] != 1 || out["pvol_vol_yin"][1] != 0 || out["pvol_vol_yin_y"][1] != 1 {
		t.Fatal("a 5x down bar during a yellow trend must retain the yellow risk signal")
	}
}

func TestSourceIndicatorsSuspensionAndMarketGap(t *testing.T) {
	const n, gap = 260, 245
	dates := makeStudyDates(n)
	bars := make([]BarInput, n)
	for i, date := range dates {
		bars[i] = BarInput{Date: date, Open: 10, High: 10.3, Low: 9.6, Close: 10,
			Volume: 100, Amount: 100_000, Turnover: 4, RawOpen: 10, RawClose: 10}
	}
	bars[gap-1].Close, bars[gap-1].RawClose = 10.2, 10.2
	bars[gap+1].Close, bars[gap+1].RawClose, bars[gap+1].Amount = 9.7, 9.7, 97_000
	last := &bars[n-1]
	last.Close, last.RawClose, last.High, last.Volume, last.Amount = 11.5, 11.5, 11.8, 500, 525_000
	chartBars := slices.Delete(slices.Clone(bars), gap, gap+1)
	nan := math.NaN()
	bars[gap] = BarInput{Date: dates[gap], Open: nan, High: nan, Low: nan, Close: nan,
		Volume: nan, Amount: nan, Turnover: nan, RawOpen: nan, RawClose: nan}

	t.Run("suspension matches omitted chart bar", func(t *testing.T) {
		s := NewSeriesFromBars("sh600001", bars)
		s.Suspended = make([]bool, n)
		s.Suspended[gap] = true
		got := computeSourceIndicators(s)
		chart := computeSourceIndicators(NewSeriesFromBars(s.Code, chartBars))
		for name, values := range got {
			if len(values) != n || !math.IsNaN(values[gap]) {
				t.Fatalf("%s: length=%d, suspended bar must be NaN", name, len(values))
			}
			for j, want := range chart[name] {
				i := j
				if j >= gap {
					i++
				}
				if value := values[i]; value != want && !(math.IsNaN(value) && math.IsNaN(want)) {
					t.Fatalf("%s bar %d: suspended series = %v, chart bar %d = %v", name, i, value, j, want)
				}
			}
		}
		for name, want := range map[string]float64{
			"pvol_is_heap": 1, "pvol_amo_new_high": 1, "fish_xyshsl": 4,
			"fish_big_fish": 1, "td_yellow": 1, "boxz_breakout": 1,
		} {
			if value := got[name][n-1]; value != want {
				t.Errorf("%s on final bar = %v, want %v", name, value, want)
			}
		}
		if cys := got["fish_cys13"][n-1]; !finite(cys) || cys <= 5 {
			t.Errorf("fish_cys13 on final bar = %v, want a known cost deviation above 5%%", cys)
		}
		if got["td_yellow_out"][gap+1] != 1 {
			t.Errorf("td_yellow_out on reopening bar = %v, want 1", got["td_yellow_out"][gap+1])
		}
		for end := gap; end < n; end++ {
			prefix := computeSourceIndicators(s.sliceBars(0, end+1))
			for name, values := range prefix {
				value, want := values[end], got[name][end]
				if value != want && !(math.IsNaN(value) && math.IsNaN(want)) {
					t.Fatalf("%s bar %d: prefix = %v, full = %v", name, end, value, want)
				}
			}
		}
	})

	t.Run("market gap survives compaction", func(t *testing.T) {
		s := NewSeriesFromBars("sh600001", bars)
		s.Suspended, s.MarketGap = make([]bool, n), make([]bool, n)
		s.Suspended[20], s.MarketGap[gap] = true, true
		out := computeSourceIndicators(s)
		for name, warmup := range map[string]int{"fish_xys0": 1, "fish_xys1": 2, "fish_xys2": 3} {
			for i := gap; i <= gap+warmup; i++ {
				if got := out[name][i]; !math.IsNaN(got) {
					t.Errorf("%s bar %d = %v, want NaN", name, i, got)
				}
			}
			if got := out[name][gap+warmup+1]; !finite(got) {
				t.Errorf("%s failed to recover after its warmup: %v", name, got)
			}
		}
		for _, name := range []string{"pvol_is_heap", "pvol_amo_new_high", "fish_xyshsl", "fish_big_fish", "boxz_breakout"} {
			if got := out[name][n-1]; !math.IsNaN(got) {
				t.Errorf("%s on final bar = %v, want NaN with a market gap in the window", name, got)
			}
		}
	})
}

func TestSourceLiangWangSkyAmountWindow(t *testing.T) {
	for _, tc := range []struct {
		name      string
		bars      int
		oldAmount float64
		want      float64
	}{
		{"larger spike inside at 249 bars ago", 250, 1e9, 0},
		{"larger spike outside at 250 bars ago", 251, 1e9, 1},
		{"tie for the rolling high", 250, 5e5, 1},
		{"missing historical amount", 250, math.NaN(), 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := newWave2bIndicatorSeries(tc.bars)
			for i := range s.Volume {
				s.Volume[i], s.Amount[i] = 100, 1e5
			}
			last := s.Len() - 1
			s.Amount[0], s.Amount[last], s.Volume[last] = tc.oldAmount, 5e5, 500
			if got := computeSourceIndicators(s)["pvol_liang_wang"][last]; got != tc.want {
				t.Fatalf("pvol_liang_wang = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestSuperchartIndicatorsCrossLanguage(t *testing.T) {
	golden := readExtendedChartGolden(t)
	s := goldenSeries(golden.Bars)
	for expr, values := range golden.Extended {
		t.Run(expr, func(t *testing.T) {
			p := compileChartFormula(t, expr)
			for i, got := range evalNode(p.root, s) {
				assertChartGolden(t, expr, i, got, values[i])
				atDate, known := p.EvalValueAtDate(s, s.Dates[i])
				if known {
					assertChartGolden(t, expr, i, atDate, values[i])
				} else if values[i] != nil {
					t.Fatalf("public date evaluation returned missing at %d", i)
				}
			}
		})
	}
	for _, expr := range []string{"obv(2)", "vwap(0)", "wr(1)", "bbi(3,6)", "sar(0,0.2)", "atr(close)", "supertrend(5,volume)"} {
		if _, err := Compile(expr); err == nil {
			t.Errorf("expected invalid chart parameters to be rejected: %s", expr)
		}
	}
}

func TestExtendedFormulaPrimitives(t *testing.T) {
	nan := math.NaN()
	s := &Series{
		Close:    []float64{nan, 2, 4, 3, 4, nan, 1, 6, 6},
		Volume:   []float64{1, 2, 0.5, -1, 2, 0.5, nan, 0.25, 1},
		Amount:   []float64{nan, 4, 8, 6, 8, nan, 2, 12, 12},
		Turnover: []float64{nan, 1, 2, 3, 4, nan, 6, 7, 8},
	}
	tests := map[string][]float64{
		"wma(close,3)":             {nan, nan, nan, 19.0 / 6, 22.0 / 6, nan, nan, nan, 31.0 / 6},
		"dma(close,vol)":           {nan, 2, 3, 3, 4, nan, nan, 4.5, 6},
		"count(close>2,0)":         {nan, 0, 1, 2, 3, nan, 3, 4, 5},
		"hhv(close,0)":             {nan, 2, 4, 4, 4, nan, 4, 6, 6},
		"llv(close,0)":             {nan, 2, 2, 2, 2, nan, 1, 1, 1},
		"toprange(close)":          {nan, 0, 1, 0, 1, nan, 0, 1, 0},
		"barscount(close)":         {nan, 1, 2, 3, 4, nan, 5, 6, 7},
		"not(amo > 6 and hsl > 2)": {nan, 1, 1, 1, 0, nan, 1, 0, 0},
	}
	for expr, want := range tests {
		p := compileChartFormula(t, expr)
		for i, got := range evalNode(p.root, s) {
			if got != want[i] && !(math.IsNaN(got) && math.IsNaN(want[i])) {
				t.Errorf("%s bar %d: got %v, expected %v", expr, i, got, want[i])
			}
		}
	}
	alias := compileChartFormula(t, "vol > 0 and amo > 0 and hsl > 0")
	if !alias.UsesShareCapital() || !slices.Equal(alias.UsedIdents(), []string{"amount", "turnover", "volume"}) {
		t.Fatal("aliases must carry the same data requirements as the canonical identifiers")
	}
	for _, expr := range []string{"not()", "not(close,volume)", "wma(close,0)", "dma(close)", "count(close,-1)", "toprange()", "barscount(close,1)"} {
		if _, err := Compile(expr); err == nil {
			t.Errorf("expected invalid primitive parameters to be rejected: %s", expr)
		}
	}
}

func TestIndicatorHistoryOnPublicDateWindow(t *testing.T) {
	s := &Series{Close: make([]float64, 280), Dates: make([]string, 280)}
	for i := range s.Close {
		s.Close[i] = float64(i + 1)
		s.Dates[i] = time.Date(2024, 1, 1+i, 0, 0, 0, 0, time.UTC).Format(time.DateOnly)
	}
	// More than one year is already loaded; the earliest values still count.
	for expr, want := range map[string]float64{
		"llv(close,0)": 1, "count(close>0,0)": 280, "barscount(close)": 280,
		"toprange(close)": 279, "ref(barscount(close),1)": 279, "dma(close,0)": 1,
	} {
		p := compileChartFormula(t, expr)
		got, known := p.EvalValueAtDate(s, s.Dates[279])
		if !known || got != want {
			t.Errorf("%s: got %v/%t, want %v", expr, got, known, want)
		}
	}
	_ = evalIdent("td_yellow", s)
	if s.sourceCache["fish_xys0"] != nil || s.sourceCache["boxz_breakout"] != nil || s.sourceCache["pvol_vol_yin"] != nil {
		t.Fatal("top/bottom computed unrelated groups")
	}
	first := evalIdent("fish_xys0", s)
	throughWindow := evalIdent("fish_xys0", s.WindowEndingAt(270, 5))
	if &throughWindow[0] != &first[266] {
		t.Fatal("multiple indicators and date windows must share one source calculation")
	}
}

func TestSourceRound10Boundary(t *testing.T) {
	if sourceRound10(-0.5e-10) != 0 || sourceRound10(0.5e-10) != 1e-10 ||
		sourceRound10(math.Nextafter(0.5e-10, 0)) != 0 {
		t.Fatal("round10 must follow the chart's half-toward-positive-infinity rule")
	}
}

func TestSourceFishGoldFiltersAndCausality(t *testing.T) {
	nan := math.NaN()
	for _, tc := range []struct {
		name           string
		x0, x1, spread []float64
		close, open    []float64
		want           []float64
	}{
		{"flat noise", []float64{0, .01, .02}, []float64{0, .01, .02}, []float64{0, .01, .02},
			[]float64{10, 10, 10}, []float64{10, 10, 10}, []float64{nan, 0, 0}},
		{"ghost cross consumes the attempt", []float64{0, .04, .24}, []float64{0, .06, .20}, []float64{0, .02, .04},
			[]float64{10, 11, 12}, []float64{10, 10, 11}, []float64{nan, 0, 0}},
		{"down-day lag", []float64{0, .11}, []float64{0, .06}, []float64{0, .02},
			[]float64{10, 9}, []float64{10, 9.5}, []float64{nan, 0}},
		{"deadband then breakout", []float64{0, .01, .21, .4}, []float64{0, .01, .07, .15}, []float64{0, .012, .02, .04},
			[]float64{10, 10, 11, 12}, []float64{10, 10, 10, 11}, []float64{nan, 0, 1, 0}},
		{"bottom cross with positive candle", []float64{-.7, -.53}, []float64{-.80, -.74}, []float64{-.01, .03},
			[]float64{10, 9.8}, []float64{10, 9.6}, []float64{nan, 1}},
		{"gap disarms", []float64{0, nan, .11, .32}, []float64{0, nan, .06, .13}, []float64{0, nan, .02, .05},
			[]float64{10, nan, 11, 12}, []float64{10, nan, 10, 11}, []float64{nan, nan, nan, 0}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			x2 := make([]float64, len(tc.x1))
			for i := range x2 {
				x2[i] = tc.x1[i] - tc.spread[i]
			}
			for end := 1; end <= len(tc.want); end++ {
				s := &Series{Dates: makeStudyDates(end), Close: tc.close[:end], Open: tc.open[:end]}
				got := sourceFishGold(s, tc.x0[:end], tc.x1[:end], x2[:end])[end-1]
				if want := tc.want[end-1]; got != want && !(math.IsNaN(got) && math.IsNaN(want)) {
					t.Fatalf("bar %d: fish_gold=%v, want %v", end-1, got, want)
				}
			}
		})
	}
}

func TestNewSeriesFromBarsExDividendAndMissingFacts(t *testing.T) {
	// 1. 除权日：前一日原始收盘 20（QFQ 后 10），除权日交易所昨收 10、开盘 11、收盘 10.5
	bars := []BarInput{
		{Date: "2024-01-02", Open: 9, High: 11, Low: 8.5, Close: 10, PrevClose: 19, Volume: 10000, Amount: 190000, RawOpen: 18, RawHigh: 22, RawLow: 17, RawClose: 20},
		{Date: "2024-01-03", Open: 11, High: 12, Low: 9, Close: 10.5, PrevClose: 10, Volume: 10000, Amount: 105000, RawOpen: 11, RawHigh: 12, RawLow: 9, RawClose: 10.5},
	}
	s := NewSeriesFromBars("sh600001", bars)
	if got := evalIdent("pvol_fake_yin", s)[1]; got != 1 {
		t.Fatalf("ex-dividend day pvol_fake_yin = %v, want 1", got)
	}
	if pct := evalIdent("pct", s)[1]; math.Abs(pct-5.0) > 1e-9 {
		t.Fatalf("ex-dividend day pct = %v, want 5.0", pct)
	}

	// 2. 早期除权日再叠加后续 2:1 拆股（QFQ Close=5.25, RawClose=10.5, 交易所原始昨收=10）：
	//    原式仍读原始昨收 10（假阴真阳=1），pct 使用同复权口径昨收 5.0（+5%）
	scaled := []BarInput{
		{Date: "2024-01-02", Open: 4.5, High: 5.5, Low: 4.25, Close: 5, PrevClose: 19, Volume: 10000, Amount: 190000, RawOpen: 18, RawHigh: 22, RawLow: 17, RawClose: 20},
		{Date: "2024-01-03", Open: 5.5, High: 6, Low: 4.5, Close: 5.25, PrevClose: 10, Volume: 10000, Amount: 105000, RawOpen: 11, RawHigh: 12, RawLow: 9, RawClose: 10.5},
	}
	sScaled := NewSeriesFromBars("sh600001", scaled)
	if got := evalIdent("pvol_fake_yin", sScaled)[1]; got != 1 {
		t.Fatalf("scaled ex-dividend day pvol_fake_yin = %v, want 1", got)
	}
	if pct := evalIdent("pct", sScaled)[1]; math.Abs(pct-5.0) > 1e-9 {
		t.Fatalf("scaled ex-dividend day pct = %v, want 5.0", pct)
	}

	// 3. 图表仅传 K 线时，未提供涨跌停/ST 事实，必须返回 EvalUnknown 而非伪造 0/false
	for _, expr := range []string{"in_zt == 0", "in_dt == 0", "is_st == 0"} {
		p := compileChartFormula(t, expr)
		if out := p.EvalAtDate(s, "2024-01-03"); out != EvalUnknown {
			t.Fatalf("%s on chart-only bars = %v, want EvalUnknown", expr, out)
		}
	}
}

func TestVWAPAndOBVMissingVsGenuineZeroVolume(t *testing.T) {
	nan := math.NaN()
	// A. 真零量（如停牌/零成交但量字段明确为 0）：不污染窗口，VWAP 与 OBV 仍为确定有限值
	zeroVol := &Series{
		Dates:  []string{"2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05"},
		High:   []float64{10, 11, 12, 13},
		Low:    []float64{10, 11, 12, 13},
		Close:  []float64{10, 11, 12, 13},
		Volume: []float64{100, 0, 100, 200},
	}
	vwapZ := chartVWAP(zeroVol, 3)
	if !finite(vwapZ[2]) || math.Abs(vwapZ[2]-11.0) > 1e-9 {
		t.Fatalf("genuine zero-vol vwap[2] = %v, want 11.0", vwapZ[2])
	}
	obvZ := chartOBV(zeroVol)
	if !finite(obvZ[1]) || obvZ[1] != 0 || !finite(obvZ[2]) || obvZ[2] != 100 || !finite(obvZ[3]) || obvZ[3] != 300 {
		t.Fatalf("genuine zero-vol obv = %v, want [0 0 100 300]", obvZ)
	}

	// B. 缺测成交量（NaN）：窗口含缺量日时 VWAP 返回 NaN；OBV 在缺量日及后续累计均返回 NaN
	missingVol := &Series{
		Dates:  []string{"2024-01-02", "2024-01-03", "2024-01-04", "2024-01-05"},
		High:   []float64{10, 11, 12, 13},
		Low:    []float64{10, 11, 12, 13},
		Close:  []float64{10, 11, 12, 13},
		Volume: []float64{100, nan, 100, 200},
	}
	vwapM := chartVWAP(missingVol, 2)
	if !math.IsNaN(vwapM[1]) || !math.IsNaN(vwapM[2]) || !finite(vwapM[3]) {
		t.Fatalf("missing-vol vwap(2) = %v, want [finite NaN NaN finite]", vwapM)
	}
	obvM := chartOBV(missingVol)
	if !finite(obvM[0]) || obvM[0] != 0 || !math.IsNaN(obvM[1]) || !math.IsNaN(obvM[2]) || !math.IsNaN(obvM[3]) {
		t.Fatalf("missing-vol obv = %v, want [0 NaN NaN NaN]", obvM)
	}
}

func TestChartFishLevelMatchesUnroundedScreenerLevel(t *testing.T) {
	// 55 trading bars with constant turnover=3.802 (rounds to 3.80 for display) and price rising above 13-day cost (CYS13 > 5).
	// Screener evaluates unrounded EMA (3.802 > 3.8 => level 3 大鱼); chart must match level 3 instead of re-thresholding rounded 3.80.
	const n = 60
	bars := make([]BarInput, n)
	for i := range n {
		closeP := 10.0
		if i == n-1 {
			closeP = 11.0 // CYS13 ≈ +8.5% > 5
		}
		bars[i] = BarInput{
			Date:        time.Date(2025, 1, 2, 0, 0, 0, 0, time.UTC).AddDate(0, 0, i).Format("2006-01-02"),
			Open:        closeP,
			High:        closeP * 1.01,
			Low:         closeP * 0.99,
			Close:       closeP,
			PrevClose:   math.NaN(),
			Volume:      1000,
			Amount:      closeP * 1000 * 100,
			Turnover:    3.802,
			RawOpen:     closeP,
			RawHigh:     closeP * 1.01,
			RawLow:      closeP * 0.99,
			RawClose:    closeP,
			AvgPrice:    closeP,
			HasAvgPrice: true,
		}
	}
	s := NewSeriesFromBars("sh600519", bars)
	scr := s.SourceIndicators()
	rows := ComputeChartSourceIndicators("sh600519", bars, SourceIndicatorOptions{Period: "101", PriceBasis: "qfq"})
	last := n - 1
	if math.Abs(scr["fish_xyshsl"][last]-3.802) > 1e-12 || rows[last].Xyshsl == nil || *rows[last].Xyshsl != 3.80 {
		t.Fatalf("turnover must keep raw precision until chart projection: raw=%v display=%v", scr["fish_xyshsl"][last], rows[last].Xyshsl)
	}
	// Equal-volume EMA cost is 10 + 1/7 on the last bar; no intermediate rounding.
	if math.Abs(scr["fish_cys13"][last]-(11/(10+1.0/7)-1)*100) > 1e-12 || rows[last].Cys13 == nil || *rows[last].Cys13 != 8.45 {
		t.Fatal("CYS13 must retain raw precision and round only the display")
	}
	if scr["fish_level"][last] != 3 {
		t.Fatalf("screener fish_level = %v, want 3 (xyshsl=%v cys13=%v)", scr["fish_level"][last], scr["fish_xyshsl"][last], scr["fish_cys13"][last])
	}
	if rows[last].FishLevel != 3 || !strings.Contains(rows[last].FishText, "大鱼(>3.8)") {
		t.Fatalf("chart fishLevel=%d fishText=%q must match screener level 3 (xyshsl=%v)", rows[last].FishLevel, rows[last].FishText, rows[last].Xyshsl)
	}
}

func TestRawPriceBoundaryDoesNotFalseTriggerFakeYin(t *testing.T) {
	// Bar 0..5: adjusted Close=10, Raw* missing (NaN). Bar 6: adjusted Close=9.75, RawOpen=20, RawClose=19.50, PrevClose missing (NaN).
	// Without preserving NaN on bar 5's rawClose, sourcePreClose would compare RawClose(19.50) > adjusted Close(10) and falsely report fake_yin.
	nan := math.NaN()
	bars := make([]BarInput, 7)
	for i := range 6 {
		bars[i] = BarInput{
			Date: time.Date(2025, 2, 1, 0, 0, 0, 0, time.UTC).AddDate(0, 0, i).Format("2006-01-02"),
			Open: 10, High: 10.2, Low: 9.8, Close: 10, PrevClose: nan,
			Volume: 1000, Amount: 1000000, Turnover: 2.0,
			RawOpen: nan, RawHigh: nan, RawLow: nan, RawClose: nan,
			AvgPrice: 10, HasAvgPrice: true,
		}
	}
	bars[6] = BarInput{
		Date: "2025-02-07",
		Open: 10.0, High: 10.1, Low: 9.7, Close: 9.75, PrevClose: nan,
		Volume: 1000, Amount: 1970000, Turnover: 2.0,
		RawOpen: 20.0, RawHigh: 20.2, RawLow: 19.4, RawClose: 19.50,
		AvgPrice: 9.85, HasAvgPrice: true,
	}
	rows := ComputeChartSourceIndicators("sh600519", bars, SourceIndicatorOptions{Period: "101", PriceBasis: "provider-qfq", VerifiedFrom: 0, VerifiedEnd: 7})
	if rows[6].VolCode == "fake_yin" {
		t.Fatalf("raw-price missing->present boundary without exchange PrevClose must not false-report fake_yin: row=%+v", rows[6])
	}
}

func TestSourceDemandParity(t *testing.T) {
	for _, halt := range []bool{false, true} {
		s := newBarSeries("test", 295, true)
		for i := range s.Close {
			v := 10 + math.Sin(float64(i)/8)
			s.setBar(i, BarInput{Open: v + .1, Close: v, High: v + .2, Low: v - .2, Volume: float64(20 + i%5), Amount: float64(300 + i%7), Turnover: 1, PrevClose: v + .02, RawClose: v, RawOpen: v + .1})
		}
		if halt {
			s.Suspended = make([]bool, s.Len())
			s.Suspended[80] = true
		}
		all := computeSourceIndicators(s)
		for _, field := range []string{"boxz_breakout", "pvol_vol_ratio1"} {
			evalIdent(field, s)
			if s.sourceCache["td_yellow"] != nil || s.sourceCache["fish_xys0"] != nil {
				t.Fatal("unrelated recurrence", field)
			}
		}
		evalIdent("pvol_vol_yin", s)
		for k, want := range all {
			got := evalIdent(k, s)
			for i, x := range want {
				if x != got[i] && !(math.IsNaN(x) && math.IsNaN(got[i])) {
					t.Fatalf("%s[%d] = %v, want %v", k, i, got[i], x)
				}
			}
		}
		s.macdLine(12, 26, 9, 0)
		before := LineBuilds()
		s.macdLine(12, 26, 9, 1)
		s.macdLine(12, 26, 9, 2)
		if LineBuilds() != before {
			t.Fatal("duplicate MACD")
		}
	}
}

func TestScreenRecurrenceIndependentOfWarmupLength(t *testing.T) {
	for name, recursive := range map[string]bool{"pvol_heap_wma5": false, "pvol_heap_wma5_up": false, "td_bottom_confirm": true, "boxz_breakout": false, "boxz_frozen_upper": true, "consec_up": true} {
		p, e := Compile(name)
		if e != nil {
			t.Fatal(e)
		}
		full, _, _, e := p.DailyInputs(func(string) bool { return false })
		if e != nil || full != recursive {
			t.Fatal(name, full, e)
		}
	}
}

func ptrNonNegOrNaN(p *float64) float64 {
	if p == nil || *p < 0 || math.IsNaN(*p) || math.IsInf(*p, 0) {
		return math.NaN()
	}
	return *p
}

// Full-family oracle for checking lazy formula evaluation.
func computeSourceIndicators(s *Series) map[string][]float64 {
	turnover := evalIdent("turnover", s)
	for i := range min(s.Len(), len(s.Suspended)) {
		if s.suspendedAt(i) {
			return computeSourceIndicatorsWithoutSuspensions(s, turnover, "")
		}
	}
	return computeSourceIndicatorBarsWithAux(s, turnover, nil)
}
