package screener

import (
	"math"
	"strings"
)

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
	hasTurnover := false
	hasAvgPrice := false
	for _, b := range bars {
		if b.HasAvgPrice {
			hasAvgPrice = true
			break
		}
	}
	out := newBarSeries(code, n, hasAvgPrice)
	for i, b := range bars {
		out.setBar(i, b)
		hasTurnover = hasTurnover || finite(b.Turnover)
	}
	if !hasTurnover {
		out.Turnover = nil
	}
	return out
}

func newBarSeries(code string, n int, hasAvgPrice bool) *Series {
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
	if hasAvgPrice {
		out.avgPrice = nanSlice(n)
		out.avgPriceEstimated = make([]bool, n)
	}
	return out
}
func (out *Series) setBar(i int, b BarInput) {
	out.rawPrevClose[i], out.PrevClose[i] = math.NaN(), math.NaN()
	out.Dates[i] = b.Date
	out.Open[i] = b.Open
	out.High[i] = b.High
	out.Low[i] = b.Low
	out.Close[i] = b.Close
	out.Volume[i] = b.Volume
	out.Amount[i] = b.Amount
	if out.avgPrice != nil {
		out.avgPrice[i], out.avgPriceEstimated[i] = math.NaN(), false
		if b.HasAvgPrice && finite(b.AvgPrice) && b.AvgPrice > 0 {
			out.avgPrice[i] = b.AvgPrice
			out.avgPriceEstimated[i] = b.AvgPriceEstimated
		}
	}
	out.Turnover[i] = math.NaN()
	if finite(b.Turnover) {
		out.Turnover[i] = b.Turnover
	}
	out.rawOpen[i], out.rawHigh[i], out.rawLow[i], out.rawClose[i] = math.NaN(), math.NaN(), math.NaN(), math.NaN()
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
		return
	}
	out.rawPrevClose[i] = b.PrevClose
	if !finite(b.RawClose) {
		out.PrevClose[i] = b.PrevClose
	} else if b.RawClose > 0 && finite(b.Close) && b.Close > 0 {
		out.PrevClose[i] = b.PrevClose * (b.Close / b.RawClose)
	}
}

// BarBuffer owns the bar columns, never the caches of a formula evaluation.
// The owner must finish consuming a view before updating a slot.
type BarBuffer struct{ data *Series }

func NewBarBuffer(code string, capacity int) *BarBuffer {
	return &BarBuffer{newBarSeries(code, capacity, true)}
}

// Increase capacity by copying the already adjusted columns. Appending
// sessions never requires a reload of the historical prefix.
func (b *BarBuffer) Reserve(n int) {
	s := b.data
	if n <= s.Len() {
		return
	}
	size := n + 31
	for _, v := range []*[]float64{&s.Open, &s.High, &s.Low, &s.Close, &s.PrevClose, &s.Volume, &s.Amount, &s.Turnover, &s.rawOpen, &s.rawHigh, &s.rawLow, &s.rawClose, &s.rawPrevClose, &s.IsZT, &s.IsDT, &s.avgPrice} {
		*v = append(*v, make([]float64, size-len(*v))...)
	}
	s.avgPriceEstimated = append(s.avgPriceEstimated, make([]bool, size-len(s.avgPriceEstimated))...)
	s.Dates = append(s.Dates, make([]string, size-len(s.Dates))...)
}
func (b *BarBuffer) Put(i int, v BarInput) {
	b.data.setBar(i, v)
	b.data.IsZT[i], b.data.IsDT[i] = math.NaN(), math.NaN()
}
func (b *BarBuffer) View(end int) *Series { return b.data.sliceBars(0, end) }

// FiniteWindow deliberately detaches the causal prefix. Use only for a
// compiled expression whose complete dependency is bounded to n bars.
func (s *Series) FiniteWindow(n int) *Series {
	if n >= s.Len() {
		return s
	}
	return s.sliceBars(s.Len()-n, s.Len())
}

func (s *Series) RawPrices(i int) (high, close float64) { return s.rawHigh[i], s.rawClose[i] }
