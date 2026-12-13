package screener

import "math"

// Pct is a price change against the supplied trading reference, before display rounding.
func Pct(close, ref float64) float64 {
	if !(close > 0 && ref > 0) || !finite(close) || !finite(ref) {
		return math.NaN()
	}
	return (close/ref - 1) * 100
}

func Amplitude(high, low, ref float64) float64 {
	if !(ref > 0 && high >= low && low > 0) || !finite(ref) || !finite(high) {
		return math.NaN()
	}
	return (high - low) / ref * 100
}

// The caller selects the window (prior sessions or an inclusive rolling mean).
func VolumeRatio(volume, mean float64) float64 {
	if !finite(volume) || !finite(mean) || mean <= 0 {
		return math.NaN()
	}
	return volume / mean
}

// DerivedMetrics contains point-in-time daily metrics. Nil means unavailable,
// including insufficient history, gaps, or an invalid denominator.
type DerivedMetrics struct {
	Amplitude       *float64 `json:"amplitude,omitempty"`
	Pct5D           *float64 `json:"pct_5d,omitempty"`
	Pct10D          *float64 `json:"pct_10d,omitempty"`
	Pct20D          *float64 `json:"pct_20d,omitempty"`
	Pct60D          *float64 `json:"pct_60d,omitempty"`
	Pct120D         *float64 `json:"pct_120d,omitempty"`
	Pct250D         *float64 `json:"pct_250d,omitempty"`
	Drawdown20D     *float64 `json:"drawdown_20d,omitempty"`
	Drawdown60D     *float64 `json:"drawdown_60d,omitempty"`
	Pos60D          *float64 `json:"pos_60d,omitempty"`
	VolRatio5D      *float64 `json:"vol_ratio_5d,omitempty"`
	VolRatio20D     *float64 `json:"vol_ratio_20d,omitempty"`
	ConsecUp        *int     `json:"consec_up,omitempty"`
	ZTCount10D      *int     `json:"zt_count_10d,omitempty"`
	ZTCount20D      *int     `json:"zt_count_20d,omitempty"`
	Bias20          *float64 `json:"bias_20,omitempty"`
	ATR14Pct        *float64 `json:"atr14_pct,omitempty"`
	ChipProfitRatio *float64 `json:"chip_profit_ratio,omitempty"`
}

func finite(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) }

func seriesValue(values []float64, idx int) float64 {
	if idx < 0 || idx >= len(values) {
		return math.NaN()
	}
	return values[idx]
}

func metricValue(v float64) *float64 {
	if !finite(v) {
		return nil
	}
	return &v
}

// metricWindow requires a complete finite window and returns its mean and range.
func metricWindow(values []float64, idx, count int) (mean, low, high float64, ok bool) {
	if idx < count-1 || idx >= len(values) {
		return
	}
	low, high = math.Inf(1), math.Inf(-1)
	for _, v := range values[idx-count+1 : idx+1] {
		if !finite(v) {
			return 0, 0, 0, false
		}
		mean += v / float64(count)
		low, high = math.Min(low, v), math.Max(high, v)
	}
	return mean, low, high, finite(mean)
}

// ComputeDerivedMetrics reads only bars <= idx. Snapshot turnover may be used
// only for the actual final bar, never to populate earlier chip observations.
func ComputeDerivedMetrics(s *Series, idx int) DerivedMetrics {
	return ComputeDerivedMetricsFor(s, idx, true, true)
}

// ComputeDerivedMetricsFor evaluates only the requested metric families.
// Both families retain the full calculation's point-in-time and missing rules.
func ComputeDerivedMetricsFor(s *Series, idx int, needDaily, needChip bool) DerivedMetrics {
	var d DerivedMetrics
	if needDaily {
		d = computeDailyMetrics(s, idx)
	}
	if needChip && s != nil && idx >= 0 && idx < s.Len() {
		d.ChipProfitRatio = chipProfitRatio(s, idx)
	}
	return d
}

// Expressions use the daily part without calculating the separate chip model.
func computeDailyMetrics(s *Series, idx int) DerivedMetrics {
	var d DerivedMetrics
	if s == nil || idx < 0 || idx >= s.Len() {
		return d
	}
	c, pc := s.Close[idx], seriesValue(s.PrevClose, idx)
	h, l := seriesValue(s.High, idx), seriesValue(s.Low, idx)
	d.Amplitude = metricValue(Amplitude(h, l, pc))
	for _, period := range []struct {
		n   int
		out **float64
	}{{5, &d.Pct5D}, {10, &d.Pct10D}, {20, &d.Pct20D}, {60, &d.Pct60D}, {120, &d.Pct120D}, {250, &d.Pct250D}} {
		prev := seriesValue(s.Close, idx-period.n)
		if finite(c) && c > 0 && finite(prev) && prev > 0 {
			*period.out = metricValue((c/prev - 1) * 100)
		}
	}
	for _, period := range []struct {
		n   int
		out **float64
	}{{20, &d.Drawdown20D}, {60, &d.Drawdown60D}} {
		_, _, high, ok := metricWindow(s.High, idx, period.n)
		if ok && high > 0 && finite(c) && c > 0 {
			*period.out = metricValue(math.Min(0, (c/high-1)*100))
		}
	}
	_, _, high, highOK := metricWindow(s.High, idx, 60)
	_, low, _, lowOK := metricWindow(s.Low, idx, 60)
	if highOK && lowOK && high > low && finite(c) && c > 0 {
		d.Pos60D = metricValue(math.Max(0, math.Min(100, (c-low)/(high-low)*100)))
	}
	for _, period := range []struct {
		n   int
		out **float64
	}{{5, &d.VolRatio5D}, {20, &d.VolRatio20D}} {
		mean, low, _, ok := metricWindow(s.Volume, idx, period.n)
		if ok && mean > 0 && low >= 0 {
			*period.out = metricValue(VolumeRatio(s.Volume[idx], mean))
		}
	}
	if finite(c) && c > 0 && finite(pc) && pc > 0 {
		count := 0
		for k := idx; k >= 0; k-- {
			close, prev := s.Close[k], seriesValue(s.PrevClose, k)
			if !finite(close) || !finite(prev) || prev <= 0 || close <= prev {
				break
			}
			count++
		}
		d.ConsecUp = &count
	}
	for _, period := range []struct {
		n   int
		out **int
	}{{10, &d.ZTCount10D}, {20, &d.ZTCount20D}} {
		// A missing flag makes the exact count unknown, not a false zero.
		if _, _, _, ok := metricWindow(s.IsZT, idx, period.n); ok {
			count := 0
			for _, flag := range s.IsZT[idx-period.n+1 : idx+1] {
				if flag == 1 {
					count++
				}
			}
			*period.out = &count
		}
	}
	if mean, low, _, ok := metricWindow(s.Close, idx, 20); ok && mean > 0 && low > 0 {
		d.Bias20 = metricValue((c/mean - 1) * 100)
	}
	if idx >= 14 && finite(c) && c > 0 {
		atr := 0.0
		valid := true
		for k := idx - 13; k <= idx; k++ {
			h, l, pc := seriesValue(s.High, k), seriesValue(s.Low, k), seriesValue(s.PrevClose, k)
			if !finite(h) || !finite(l) || !finite(pc) || l <= 0 || pc <= 0 || h < l {
				valid = false
				break
			}
			atr += math.Max(h-l, math.Max(math.Abs(h-pc), math.Abs(l-pc))) / 14
		}
		if valid {
			d.ATR14Pct = metricValue(atr / c * 100)
		}
	}
	return d
}

// chipProfitRatio is a 60-bin approximation, not a source-reported chip metric.
// Bars without observed turnover are omitted; no default turnover is invented.
func chipProfitRatio(s *Series, idx int) *float64 {
	turnoverAt := func(k int) float64 {
		v := seriesValue(s.Turnover, k)
		if (!finite(v) || v <= 0 || v > 100) && k == idx && idx == s.Len()-1 {
			v = s.Scalars["turnover"]
		}
		return v
	}
	valid := func(k int) bool {
		o, h, l, c, v := seriesValue(s.Open, k), seriesValue(s.High, k), seriesValue(s.Low, k), s.Close[k], seriesValue(s.Volume, k)
		t := turnoverAt(k)
		return finite(o) && finite(h) && finite(l) && finite(c) && finite(v) && finite(t) &&
			o > 0 && l > 0 && h >= l && c >= l && c <= h && v > 0 && t > 0 && t <= 100
	}
	if !valid(idx) {
		return nil
	}
	start := max(0, idx-119)
	low, high := math.Inf(1), math.Inf(-1)
	for k := start; k <= idx; k++ {
		if valid(k) {
			low, high = math.Min(low, s.Low[k]), math.Max(high, s.High[k])
		}
	}
	if high == low {
		return metricValue(100)
	}
	const binCount = 60
	width := (high - low) / binCount
	if !finite(width) || width <= 0 {
		return nil
	}
	binAt := func(price float64) int { return max(0, min(binCount-1, int((price-low)/width))) }
	var bins [binCount]float64
	for k := start; k <= idx; k++ {
		if !valid(k) {
			continue
		}
		decay := 1 - math.Min(turnoverAt(k)/100, 0.95)
		for b := range bins {
			bins[b] *= decay
		}
		first, last := binAt(s.Low[k]), binAt(s.High[k])
		weight := s.Volume[k] / float64(last-first+1)
		for b := first; b <= last; b++ {
			bins[b] += weight
		}
	}
	total, profit := 0.0, 0.0
	for b, weight := range bins {
		total += weight
		if low+(float64(b)+0.5)*width <= s.Close[idx] {
			profit += weight
		}
	}
	if total <= 0 {
		return nil
	}
	return metricValue(math.Max(0, math.Min(100, profit/total*100)))
}
