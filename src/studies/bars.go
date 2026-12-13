package screener

import "strings"

type BarInput struct {
	Date                string
	Open                float64
	High                float64
	Low                 float64
	Close               float64
	PrevClose           float64
	ReferenceSource     string
	Volume              float64
	Amount              float64
	Turnover            float64
	RawOpen             float64
	RawHigh             float64
	RawLow              float64
	RawClose            float64
	AvgPrice            float64 // 与本柱 OHLC 同复权口径的成交均价（图表路径设置 HasAvgPrice 后生效，缺测为 NaN）
	HasAvgPrice         bool
	AvgPriceEstimated   bool
	UnverifiedPrevClose bool // 不复权缓存（如 tdx-cache）无交易所除权昨收时置 true，禁止用前一日收盘冒充昨收
}

// NewSeriesFromBars 从单股 K 线切片构造可用于公式与自定义指标求值的 *Series（缺测字段须传 math.NaN()）。
func NewSeriesFromBars(code string, bars []BarInput) *Series {
	n := len(bars)
	out := &Series{
		Code:         strings.ToLower(strings.TrimSpace(code)),
		Dates:        make([]string, n),
		Open:         nanSlice(n),
		High:         nanSlice(n),
		Low:          nanSlice(n),
		Close:        nanSlice(n),
		PrevClose:    nanSlice(n),
		Volume:       nanSlice(n),
		Amount:       nanSlice(n),
		Turnover:     nanSlice(n),
		rawOpen:      nanSlice(n),
		rawHigh:      nanSlice(n),
		rawLow:       nanSlice(n),
		rawClose:     nanSlice(n),
		rawPrevClose: nanSlice(n),
		IsZT:         nanSlice(n),
		IsDT:         nanSlice(n),
	}
	hasTurnover := false
	hasAvgPrice := false
	for _, b := range bars {
		if b.HasAvgPrice {
			hasAvgPrice = true
			break
		}
	}
	if hasAvgPrice {
		out.avgPrice = nanSlice(n)
		out.avgPriceEstimated = make([]bool, n)
	}
	for i, b := range bars {
		out.Dates[i] = b.Date
		out.Open[i] = b.Open
		out.High[i] = b.High
		out.Low[i] = b.Low
		out.Close[i] = b.Close
		out.Volume[i] = b.Volume
		out.Amount[i] = b.Amount
		if hasAvgPrice {
			if b.HasAvgPrice && finite(b.AvgPrice) && b.AvgPrice > 0 {
				out.avgPrice[i] = b.AvgPrice
				out.avgPriceEstimated[i] = b.AvgPriceEstimated
			}
		}
		if finite(b.Turnover) {
			out.Turnover[i] = b.Turnover
			hasTurnover = true
		}
		// 保留逐根原价缺测状态（NaN），避免把前复权价填进 rawClose 破坏原价/复权跨界昨收守卫
		if finite(b.RawOpen) {
			out.rawOpen[i] = b.RawOpen
		}
		if finite(b.RawHigh) {
			out.rawHigh[i] = b.RawHigh
		}
		if finite(b.RawLow) {
			out.rawLow[i] = b.RawLow
		}
		if finite(b.RawClose) {
			out.rawClose[i] = b.RawClose
		}
		// Keep the raw reference for source indicators. Daily pct must use
		// the same price scale as Close, never the preceding bar as a substitute.
		if b.UnverifiedPrevClose || !(b.PrevClose > 0) || !finite(b.PrevClose) {
			continue
		}
		out.rawPrevClose[i] = b.PrevClose
		if !finite(b.RawClose) {
			out.PrevClose[i] = b.PrevClose
		} else if b.RawClose > 0 && finite(b.Close) && b.Close > 0 {
			out.PrevClose[i] = b.PrevClose * (b.Close / b.RawClose)
		}
	}
	if !hasTurnover {
		out.Turnover = nil
	}
	return out
}
