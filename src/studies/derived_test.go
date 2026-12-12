package screener

import (
	"encoding/json"
	"math"
	"reflect"
	"testing"
)

func assertMetric(t *testing.T, name string, got *float64, want float64) {
	t.Helper()
	if got == nil || math.Abs(*got-want) > 1e-9 {
		t.Fatalf("%s: got %v, want %.12f", name, got, want)
	}
}

func derivedFixture(n int) *Series {
	closes := make([]float64, n)
	for i := range closes {
		closes[i] = 100 + float64(i)
	}
	s := makeTrendSeries(closes)
	s.Turnover = make([]float64, n)
	for i, c := range closes {
		s.High[i], s.Low[i], s.Open[i] = c+1, c-1, c
		s.Volume[i], s.Turnover[i] = 100, 5
		if i%5 == 0 {
			s.IsZT[i] = 1
		}
	}
	return s
}

func TestDerivedMetricsExactPeriods(t *testing.T) {
	s := derivedFixture(251)
	d := ComputeDerivedMetrics(s, 250)
	for _, tc := range []struct {
		name string
		got  *float64
		want float64
	}{
		{"amplitude", d.Amplitude, 2.0 / 349 * 100},
		{"pct5", d.Pct5D, (350.0/345 - 1) * 100},
		{"pct10", d.Pct10D, (350.0/340 - 1) * 100},
		{"pct20", d.Pct20D, (350.0/330 - 1) * 100},
		{"pct60", d.Pct60D, (350.0/290 - 1) * 100},
		{"pct120", d.Pct120D, (350.0/230 - 1) * 100},
		{"pct250", d.Pct250D, 250},
		{"drawdown20", d.Drawdown20D, (350.0/351 - 1) * 100},
		{"drawdown60", d.Drawdown60D, (350.0/351 - 1) * 100},
		{"position60", d.Pos60D, 60.0 / 61 * 100},
		{"volume5", d.VolRatio5D, 1}, {"volume20", d.VolRatio20D, 1},
		{"bias20", d.Bias20, (350.0/340.5 - 1) * 100},
		{"atr14", d.ATR14Pct, 2.0 / 350 * 100},
	} {
		assertMetric(t, tc.name, tc.got, tc.want)
	}
	if d.ConsecUp == nil || *d.ConsecUp != 250 || d.ZTCount10D == nil || *d.ZTCount10D != 2 || d.ZTCount20D == nil || *d.ZTCount20D != 4 {
		t.Fatalf("unexpected counts: %+v", d)
	}
	if d.ChipProfitRatio == nil || *d.ChipProfitRatio < 0 || *d.ChipProfitRatio > 100 {
		t.Fatal("chip ratio outside range")
	}
	if _, err := json.Marshal(d); err != nil {
		t.Fatal(err)
	}
}

func TestComputeDerivedMetricsForLazyFamilies(t *testing.T) {
	s := derivedFixture(251)
	full := ComputeDerivedMetrics(s, 250)
	for _, flags := range [][2]bool{{false, false}, {true, false}, {false, true}, {true, true}} {
		got := ComputeDerivedMetricsFor(s, 250, flags[0], flags[1])
		want := full
		if !flags[0] {
			want = DerivedMetrics{ChipProfitRatio: full.ChipProfitRatio}
		}
		if !flags[1] {
			want.ChipProfitRatio = nil
		}
		gotJSON, err := json.Marshal(got)
		if err != nil {
			t.Fatal(err)
		}
		wantJSON, err := json.Marshal(want)
		if err != nil {
			t.Fatal(err)
		}
		if string(gotJSON) != string(wantJSON) {
			t.Fatalf("families %v: %s != %s", flags, gotJSON, wantJSON)
		}
	}
	if allocs := testing.AllocsPerRun(20, func() {
		if got := ComputeDerivedMetricsFor(s, 250, false, false); got != (DerivedMetrics{}) {
			panic("unexpected derived values")
		}
	}); allocs != 0 {
		t.Fatalf("unused derived families allocated: %v", allocs)
	}
}

func TestDerivedMissingAndInvalidInputs(t *testing.T) {
	for _, d := range []DerivedMetrics{ComputeDerivedMetrics(nil, 0), ComputeDerivedMetrics(derivedFixture(1), -1), ComputeDerivedMetrics(derivedFixture(1), 1)} {
		if !reflect.DeepEqual(d, DerivedMetrics{}) {
			t.Fatalf("invalid input: %+v", d)
		}
	}
	s := derivedFixture(61)
	d := ComputeDerivedMetrics(s, 0)
	if d.Pct5D != nil || d.Pct250D != nil || d.Drawdown20D != nil || d.Pos60D != nil || d.VolRatio5D != nil || d.Bias20 != nil || d.ATR14Pct != nil || d.ZTCount10D != nil {
		t.Fatal("fabricated history")
	}
	if d.ConsecUp == nil || *d.ConsecUp != 0 {
		t.Fatal("flat day must be known zero")
	}
	s.High[58], s.Low[58], s.Volume[58], s.IsZT[58], s.Close[58] = math.NaN(), math.NaN(), math.NaN(), math.NaN(), math.NaN()
	d = ComputeDerivedMetrics(s, 60)
	if d.Drawdown20D != nil || d.Drawdown60D != nil || d.Pos60D != nil || d.VolRatio5D != nil || d.VolRatio20D != nil || d.ZTCount10D != nil || d.Bias20 != nil || d.ATR14Pct != nil {
		t.Fatal("gap treated as data")
	}
	if d.ConsecUp == nil || *d.ConsecUp != 2 {
		t.Fatal("consecutive run must stop at gap")
	}
	s.Close[55] = math.Inf(1)
	if ComputeDerivedMetrics(s, 60).Pct5D != nil {
		t.Fatal("infinite return endpoint")
	}
	s.Close[60] = math.NaN()
	if ComputeDerivedMetrics(s, 60).ConsecUp != nil {
		t.Fatal("missing close became zero streak")
	}
	s = &Series{Close: []float64{10}}
	d = ComputeDerivedMetrics(s, 0)
	if d.Amplitude != nil || d.ConsecUp != nil || d.ChipProfitRatio != nil {
		t.Fatal("absent slices fabricated data")
	}
}

func TestDerivedClampsAndDenominators(t *testing.T) {
	s := derivedFixture(61)
	s.Close[60] = 1000
	d := ComputeDerivedMetrics(s, 60)
	assertMetric(t, "drawdown clamp", d.Drawdown20D, 0)
	assertMetric(t, "position clamp", d.Pos60D, 100)
	for i := range s.Close {
		s.High[i], s.Low[i], s.Volume[i] = 10, 10, 0
	}
	d = ComputeDerivedMetrics(s, 60)
	if d.Pos60D != nil || d.VolRatio5D != nil {
		t.Fatal("zero denominator")
	}
	s.PrevClose[60] = math.NaN()
	if ComputeDerivedMetrics(s, 60).Amplitude != nil {
		t.Fatal("missing previous close")
	}
}

func TestDerivedChipDecayAndNoFutureLeak(t *testing.T) {
	s := makeTrendSeries([]float64{10, 20, 15})
	s.Open, s.High, s.Low = []float64{10, 20, 15}, []float64{10, 20, 20}, []float64{10, 20, 10}
	s.Volume, s.Turnover = []float64{100, 100, 100}, []float64{50, 50, 50}
	// Old low-price weight is 25; 50 of today's 100 lies below 15.
	assertMetric(t, "chip decay", ComputeDerivedMetrics(s, 2).ChipProfitRatio, 75.0/175*100)
	before := ComputeDerivedMetrics(s, 1)
	s.Close[2], s.High[2], s.Volume[2], s.Turnover[2] = 999, 1000, 1e9, 100
	s.Scalars = map[string]float64{"turnover": 99}
	if after := ComputeDerivedMetrics(s, 1); !reflect.DeepEqual(before, after) {
		t.Fatal("future data changed historical metrics")
	}
	s.Turnover = nil
	if ComputeDerivedMetrics(s, 1).ChipProfitRatio != nil {
		t.Fatal("snapshot turnover leaked into past")
	}
	s = makeTrendSeries([]float64{10, 10})
	s.Scalars = map[string]float64{"turnover": 5}
	if ComputeDerivedMetrics(s, 1).ChipProfitRatio == nil {
		t.Fatal("latest snapshot fallback unavailable")
	}
	s.Scalars = nil
	if ComputeDerivedMetrics(s, 1).ChipProfitRatio != nil {
		t.Fatal("invented default turnover")
	}
}
