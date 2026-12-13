package screener

func Hands(shares float64) float64 { return shares / 100 }
func Shares(hands float64) float64 { return hands * 100 }

func TradeAverage(yuan, shares float64) (float64, bool) {
	if !(yuan > 0 && shares > 0) || !finite(yuan) || !finite(shares) {
		return 0, false
	}
	price := yuan / shares
	return price, finite(price) && price > 0
}

// CalcDailyVWAP computes the unrounded daily transaction price from yuan and lots of 100 shares.
func CalcDailyVWAP(amountYuan, volumeHands, low, high float64) (float64, bool) {
	price, ok := TradeAverage(amountYuan, Shares(volumeHands))
	// Check the scale against any available raw bounds. The average itself
	// needs only the amount and share count for the same transactions.
	if !ok || low > 0 && price < low*0.98 || high > 0 && price > high*1.02 || high > 0 && low > high {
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
