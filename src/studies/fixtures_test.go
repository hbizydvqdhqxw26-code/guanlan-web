package screener

import (
	"fmt"
	"time"
)

func makeTrendSeries(closes []float64) *Series {
	n := len(closes)
	s := &Series{
		Code:      "sh600001",
		Dates:     make([]string, n),
		Open:      make([]float64, n),
		High:      make([]float64, n),
		Low:       make([]float64, n),
		Close:     make([]float64, n),
		PrevClose: make([]float64, n),
		Volume:    make([]float64, n),
		Amount:    make([]float64, n),
		IsST:      make([]bool, n),
		IsZT:      make([]float64, n),
		IsDT:      make([]float64, n),
	}
	base := time.Date(2026, 1, 2, 0, 0, 0, 0, time.UTC)
	for i, c := range closes {
		s.Dates[i] = base.AddDate(0, 0, i).Format("2006-01-02")
		s.Open[i] = c * 0.99
		s.High[i] = c * 1.02
		s.Low[i] = c * 0.98
		s.Close[i] = c
		if i > 0 {
			s.PrevClose[i] = closes[i-1]
		} else {
			s.PrevClose[i] = c
		}
		s.Volume[i] = 10000 // 手
		s.Amount[i] = c * 1000000
	}
	return s
}
func makeStudyDates(n int) []string {
	out := make([]string, n)
	// 生成连续人工交易日（2026-01-01 起按单调日期编号）
	y, m, d := 2026, 1, 2
	daysInMonth := []int{0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31}
	for i := 0; i < n; i++ {
		out[i] = fmt.Sprintf("%04d-%02d-%02d", y, m, d)
		d++
		if d > daysInMonth[m] {
			d = 1
			m++
			if m > 12 {
				m = 1
				y++
			}
		}
	}
	return out
}
