package screener

import "strings"

type BarInput struct {
	Date                string
	Open                float64
	High                float64
	Low                 float64
	Close               float64
	PrevClose           float64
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
		if b.UnverifiedPrevClose {
			out.strictPrevClose = true
			continue
		}
		// 交易所原始昨收优先保留（除权日用于原式假阴真阳判定），缺测时仅在相邻两根同为原价或同无原价时回退前一日收盘
		if finite(b.PrevClose) && b.PrevClose > 0 {
			out.rawPrevClose[i] = b.PrevClose
		} else if i > 0 && finite(b.RawClose) == finite(bars[i-1].RawClose) {
			if prev := sourceRawOrPrice(out.rawClose, out.Close, i-1); finite(prev) && prev > 0 {
				out.rawPrevClose[i] = prev
			}
		}
		// 计算口径昨收（用于 pct）必须与当根 Close 同复权口径：
		// 已知原始收盘与当根收盘时按同日复权比换算交易所昨收；未传原始价时按单口径采信；口径冲突则留缺测。
		if finite(b.PrevClose) && b.PrevClose > 0 {
			if finite(b.RawClose) {
				if b.RawClose > 0 && finite(b.Close) && b.Close > 0 {
					out.PrevClose[i] = b.PrevClose * (b.Close / b.RawClose)
				}
			} else {
				out.PrevClose[i] = b.PrevClose
			}
		} else if i > 0 && finite(bars[i-1].Close) && bars[i-1].Close > 0 {
			out.PrevClose[i] = bars[i-1].Close
		}
	}
	if !hasTurnover {
		out.Turnover = nil
	}
	return out
}
