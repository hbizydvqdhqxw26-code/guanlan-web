package screener

import (
	"math"
	"sort"
	"time"
)

// QuoteWindowSummary describes the quote history available as of its own bar.
type QuoteWindowSummary struct {
	YTD              *float64 `json:"ytd"`
	YTDAnchorDate    string   `json:"ytdAnchorDate"`
	WindowBars       int      `json:"windowBars"`
	WindowTargetBars int      `json:"windowTargetBars"`
	WindowComplete   bool     `json:"windowComplete"`
	WindowLow        *float64 `json:"windowLow"`
	WindowHigh       *float64 `json:"windowHigh"`
	WindowPosPct     *float64 `json:"windowPosPct"`
	DistFromHighPct  *float64 `json:"distFromHighPct"`
	Perf1W           *float64 `json:"perf1w"`
	Perf1M           *float64 `json:"perf1m"`
	Perf3M           *float64 `json:"perf3m"`
	Perf6M           *float64 `json:"perf6m"`
	Perf1Y           *float64 `json:"perf1y"`
	AvgVol           *float64 `json:"avgVol"`
	VolRatio         *float64 `json:"volRatio"`
	PrevClose        *float64 `json:"prevClose"`
	ChangeVal        *float64 `json:"changeVal"`
	DayLow           *float64 `json:"dayLow"`
	DayHigh          *float64 `json:"dayHigh"`
	DayPosPct        *float64 `json:"dayPosPct"`
}

type quotePriceRange struct{ low, high float64 }

func emptyQuotePriceRange() quotePriceRange {
	return quotePriceRange{math.Inf(1), math.Inf(-1)}
}

func (r *quotePriceRange) include(low, high float64) {
	if finite(low) && low > 0 {
		r.low = min(r.low, low)
	}
	if finite(high) && high > 0 {
		r.high = max(r.high, high)
	}
}

func (r quotePriceRange) position(close float64) *float64 {
	if !finite(close) || close <= 0 || r.high <= r.low {
		return nil
	}
	return optFloatPtr(max(0, min(100, ((close-r.low)/(r.high-r.low))*100)))
}

func quoteReturn(close, base float64) *float64 {
	if !finite(close) || close <= 0 || !finite(base) || base <= 0 {
		return nil
	}
	return optFloatPtr(((close - base) / base) * 100)
}

func quoteAverageVolume(values []float64, minimum int) *float64 {
	var sum float64
	count := 0
	for _, v := range values {
		if finite(v) && v >= 0 {
			sum += v
			count++
		}
	}
	if count < minimum {
		return nil
	}
	return optFloatPtr(sum / float64(count))
}

// Inputs arrive in chronological order. Each summary reads only through its
// own bar so replay can use the same rows without recalculation.
func populateQuoteWindowSummaries(rows []SourceIndicatorRow, series *Series, period string) {
	target, avgBars, ratioBars, minVolumes := 0, 30, 20, 5
	switch period {
	case "101":
		target = 250
	case "102":
		target, avgBars, ratioBars = 52, 12, 10
	case "103":
		target, avgBars, ratioBars, minVolumes = 12, 12, 6, 3
	}
	minute := target == 0
	dayRange, minuteRange := emptyQuotePriceRange(), emptyQuotePriceRange()
	var previousDay, lastValidCloseDay, anchorDay time.Time
	var lastValidClose, anchorClose float64
	type datedBar struct {
		day   time.Time
		index int
	}
	dated := make([]datedBar, 0, len(rows))

	for i := range rows {
		date := series.Dates[i]
		day, _ := time.Parse(time.DateOnly, date[:min(len(date), len(time.DateOnly))])
		close := series.Close[i]
		o := &QuoteWindowSummary{WindowTargetBars: target, WindowBars: i + 1}
		if !minute || day.IsZero() || day != previousDay {
			dayRange = emptyQuotePriceRange()
		}
		dayRange.include(series.Low[i], series.High[i])
		o.DayLow, o.DayHigh = optFloatPtr(dayRange.low), optFloatPtr(dayRange.high)
		o.DayPosPct = dayRange.position(close)

		window := minuteRange
		if minute {
			window.include(series.Low[i], series.High[i])
			minuteRange = window
		} else {
			o.WindowBars = min(o.WindowBars, target)
			o.WindowComplete = o.WindowBars == target
			window = emptyQuotePriceRange()
			for j := i + 1 - o.WindowBars; j <= i; j++ {
				window.include(series.Low[j], series.High[j])
			}
		}
		o.WindowLow, o.WindowHigh = optFloatPtr(window.low), optFloatPtr(window.high)
		o.WindowPosPct = window.position(close)
		o.DistFromHighPct = quoteReturn(close, window.high)

		o.AvgVol = quoteAverageVolume(series.Volume[max(0, i+1-avgBars):i+1], minVolumes)
		priorAvg := quoteAverageVolume(series.Volume[max(0, i-ratioBars):i], minVolumes)
		if priorAvg != nil && *priorAvg > 0 && series.Volume[i] >= 0 {
			o.VolRatio = optFloatPtr(VolumeRatio(series.Volume[i], *priorAvg))
		}
		// 和主图涨跌使用同口径的参考价。未知时不能用前一根收盘顶替。
		if i > 0 && series.PrevClose[i] > 0 {
			o.PrevClose = optFloatPtr(series.PrevClose[i])
			if o.PrevClose != nil && close > 0 {
				o.ChangeVal = optFloatPtr(close - *o.PrevClose)
			}
		}

		if !day.IsZero() {
			if lastValidCloseDay.Year() == day.Year()-1 {
				anchorDay, anchorClose = lastValidCloseDay, lastValidClose
			}
			if !anchorDay.IsZero() && anchorDay.Year() == day.Year()-1 {
				o.YTD = quoteReturn(close, anchorClose)
				if o.YTD != nil {
					o.YTDAnchorDate = anchorDay.Format(time.DateOnly)
				}
			}
			if finite(close) && close > 0 {
				lastValidCloseDay, lastValidClose = day, close
			}
		}
		perfs := [...]**float64{&o.Perf1W, &o.Perf1M, &o.Perf3M, &o.Perf6M, &o.Perf1Y}
		barLookbacks := [...]int{5, 21, 63, 126, 250}
		dayLookbacks := [...]int{7, 30, 91, 182, 365}
		for p, out := range perfs {
			base := i - barLookbacks[p]
			if period != "101" {
				base = -1
				if !day.IsZero() {
					cutoff := day.AddDate(0, 0, -dayLookbacks[p])
					j := sort.Search(len(dated), func(j int) bool { return dated[j].day.After(cutoff) })
					if j > 0 {
						base = dated[j-1].index
					}
				}
			}
			if base >= 0 {
				*out = quoteReturn(close, series.Close[base])
			}
		}
		if period != "101" && !day.IsZero() {
			dated = append(dated, datedBar{day, i})
		}
		previousDay = day
		rows[i].Overview = o
	}
}
