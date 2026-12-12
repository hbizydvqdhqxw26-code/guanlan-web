package screener

// CalcDailyVWAP computes the unrounded daily transaction price from yuan and lots of 100 shares.
func CalcDailyVWAP(amountYuan, volumeHands, low, high float64) (float64, bool) {
	if !finite(amountYuan) || !finite(volumeHands) || !finite(low) || !finite(high) ||
		amountYuan <= 0 || volumeHands <= 0 || low <= 0 || high < low {
		return 0, false
	}
	price := amountYuan / (volumeHands * 100)
	if !finite(price) || price <= 0 || price < low*0.98 || price > high*1.02 {
		return 0, false
	}
	return price, true
}

// DailyVWAPAt reads the same daily transaction price as the VWAP expression.
func (s *Series) DailyVWAPAt(index int) (float64, bool) {
	if index < 0 || index >= s.Len() || s.marketGapAt(index) || s.suspendedAt(index) {
		return 0, false
	}
	// The amount is unadjusted, so check it against unadjusted prices when available.
	low, high := s.Low, s.High
	if len(s.rawLow) == s.Len() && len(s.rawHigh) == s.Len() {
		low, high = s.rawLow, s.rawHigh
	}
	return CalcDailyVWAP(seriesValue(s.Amount, index), seriesValue(s.Volume, index),
		seriesValue(low, index), seriesValue(high, index))
}
