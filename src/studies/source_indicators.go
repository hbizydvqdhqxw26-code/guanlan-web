package screener

import "math"

// SourceIndicators returns the cached chart-aligned four-group source indicators for s.
func (s *Series) SourceIndicators() map[string][]float64 {
	if s == nil {
		return nil
	}
	s.sourceOnce.Do(func() {
		prefix, start := s.prefix(s.Len())
		s.sourceCache = computeSourceIndicators(prefix)
		if start > 0 {
			for k, values := range s.sourceCache {
				s.sourceCache[k] = values[start:]
			}
		}
	})
	return s.sourceCache
}

// The four source studies mirror panels/dayk/sourceIndicators.ts. Numeric
// outputs use the chart's rounding. A false chart flag is published as 0 once
// its inputs are available; warming and missing inputs remain NaN in formulas.
func computeSourceIndicators(s *Series) map[string][]float64 {
	turnover := evalIdent("turnover", s)
	for i := range min(s.Len(), len(s.Suspended)) {
		if s.suspendedAt(i) {
			return computeSourceIndicatorsWithoutSuspensions(s, turnover)
		}
	}
	return computeSourceIndicatorBars(s, turnover)
}

func computeSourceIndicatorsWithoutSuspensions(s *Series, turnover []float64) map[string][]float64 {
	// Keep missing market days in the sequence so they still interrupt windows.
	tradedIdx := make([]int, 0, s.Len())
	marketGaps := make([]bool, 0, s.Len())
	for i := range s.Len() {
		if !s.suspendedAt(i) {
			tradedIdx = append(tradedIdx, i)
			marketGaps = append(marketGaps, s.marketGapAt(i))
		}
	}
	selectBars := func(values []float64) []float64 {
		if len(values) == 0 {
			return nil
		}
		selected := nanSlice(len(tradedIdx))
		for j, i := range tradedIdx {
			if !marketGaps[j] {
				selected[j] = seriesValue(values, i)
			}
		}
		return selected
	}
	compact := &Series{
		MarketGap:       marketGaps,
		Open:            selectBars(s.Open),
		High:            selectBars(s.High),
		Low:             selectBars(s.Low),
		Close:           selectBars(s.Close),
		PrevClose:       selectBars(s.PrevClose),
		Volume:          selectBars(s.Volume),
		Amount:          selectBars(s.Amount),
		rawOpen:         selectBars(s.rawOpen),
		rawClose:        selectBars(s.rawClose),
		rawPrevClose:    selectBars(s.rawPrevClose),
		strictPrevClose: s.strictPrevClose,
	}
	out := computeSourceIndicatorBars(compact, selectBars(turnover))
	for name, values := range out {
		aligned := nanSlice(s.Len())
		for j, i := range tradedIdx {
			aligned[i] = values[j]
		}
		out[name] = aligned
	}
	return out
}

func computeSourceIndicatorBars(s *Series, turnover []float64) map[string][]float64 {
	return computeSourceIndicatorBarsWithAux(s, turnover, nil)
}

type sourceChartAux struct {
	ma5, ma10, ma20 []float64
	ma20Up          []bool
	bottomRec       []bool
	orangeToRec     []bool
	volRatio5       []float64
	cysEstimated    []bool
	cysAbove5       []bool
	fishDead        []bool
}

// BuiltinIndicatorSemanticsVersion invalidates persisted source-indicator baselines when formula semantics change.
const BuiltinIndicatorSemanticsVersion = "source_v2"

func computeSourceIndicatorBarsWithAux(s *Series, turnover []float64, aux *sourceChartAux) map[string][]float64 {
	n := s.Len()
	out := make(map[string][]float64, len(sourceRequiredBars))
	for name := range sourceRequiredBars {
		out[name] = nanSlice(n)
	}
	close, volume, amount := s.Close, alignedValues(s.Volume, n), alignedValues(s.Amount, n)
	high, low := alignedValues(s.High, n), alignedValues(s.Low, n)
	yellow := sourceTopBottom(out, s, volume, aux)
	sourceBoxZ(out, s, high, low, close, volume, aux)
	sourcePerfectVolume(out, s, volume, amount, yellow)
	sourceFish(out, s, high, low, volume, amount, turnover, aux)
	return out
}

// Math.round in the chart resolves an exact half toward positive infinity.
func sourceRound(v, scale float64) float64 {
	v *= scale
	floor := math.Floor(v)
	if v-floor >= 0.5 {
		floor++
	}
	return floor / scale
}

func sourceRound10(v float64) float64 { return sourceRound(v, 1e10) }

func sourceShift(s *Series, values []float64) []float64 {
	return s.onTradingBars(values, func(values []float64) []float64 {
		out := nanSlice(len(values))
		if len(out) > 0 {
			copy(out[1:], values)
		}
		return out
	})
}

// Retain the chart's addition order at threshold and rounding boundaries.
func sourceSum(values []float64, period int) []float64 {
	out := nanSlice(len(values))
	for i := period - 1; i < len(values); i++ {
		sum := 0.0
		for _, v := range values[i-period+1 : i+1] {
			if !finite(v) {
				sum = math.NaN()
				break
			}
			sum += v
		}
		out[i] = sum
	}
	return out
}

func sourceMean(s *Series, values []float64, period int) []float64 {
	return s.onTradingBars(values, func(values []float64) []float64 { return fnSMA(values, period) })
}

func sourceEMA(s *Series, values []float64, period, warmup int) []float64 {
	out := nanSlice(len(values))
	alpha := 2 / float64(period+1)
	acc, run := math.NaN(), 0
	for i, v := range values {
		if s.marketGapAt(i) {
			run = 0
			acc = math.NaN()
			continue
		}
		if !finite(v) {
			run = 0
			acc = math.NaN()
			continue
		}
		if run == 0 {
			acc = v
		} else {
			acc = alpha*v + (1-alpha)*acc
		}
		run++
		if run >= warmup {
			out[i] = acc
		}
	}
	return out
}

func sourceTopBottom(out map[string][]float64, s *Series, volume []float64, aux *sourceChartAux) []bool {
	c := s.Close
	ma5, ma10, ma20 := sourceMean(s, c, 5), sourceMean(s, c, 10), sourceMean(s, c, 20)
	if aux != nil {
		aux.ma5, aux.ma10, aux.ma20 = ma5, ma10, ma20
		aux.ma20Up = make([]bool, len(c))
		aux.bottomRec = make([]bool, len(c))
		aux.orangeToRec = make([]bool, len(c))
	}
	yellow := make([]bool, len(c))
	lastY, lastG, lastDeath, lastRec := -1, -1, -1, -1
	prevYellow, prevOrange := false, false
	prevDiff, prevDeathDiff := math.NaN(), math.NaN()
	for i, close := range c {
		prev := i - 1
		o, h := seriesValue(s.Open, i), seriesValue(s.High, i)
		prevC, prevV := seriesValue(c, prev), seriesValue(volume, prev)
		m5, m20 := ma5[i], ma20[i]
		diff := sourceRound10(m5 - ma10[i])
		deathDiff := sourceRound10(ma10[i] - m5)
		m5Change := sourceRound10(m5 - seriesValue(ma5, prev))
		m20Change := sourceRound10(m20 - seriesValue(ma20, prev))
		gold := diff > 0 && prevDiff <= 0
		death := deathDiff > 0 && prevDeathDiff <= 0
		prevDiff, prevDeathDiff = diff, deathDiff

		if gold || close > m5 && diff > 0 && m5Change > 0 {
			lastY = i
		}
		if death || close < m5 && close < o && sourceRound10(close-prevC*0.99) < 0 {
			lastG = i
		}
		if death {
			lastDeath = i
		}
		rebound := m5Change > 0 && h > m5 && close > o && finite(volume[i]) &&
			finite(prevV) && volume[i] > prevV && sourceRound10(close-prevC*1.01) > 0
		rec := gold || rebound
		if rec {
			lastRec = i
		}

		// The original uses 99999 as BARSLAST's fallback for an absent event.
		gy, rr := 99999, 99999
		if lastG >= 0 {
			gy = i - lastG
		}
		if lastRec >= 0 {
			rr = i - lastRec
		}
		y := lastY >= 0 && i-lastY < gy
		orange := diff < 0 && lastDeath >= 0 && (i-lastDeath < rr || lastRec > lastDeath && m5Change < 0)
		orangeToRec := prevOrange && !orange && rec
		bottom := orangeToRec && close > m20 && m20Change > 0
		if aux != nil {
			aux.ma20Up[i] = finite(m20Change) && m20Change > 0
			aux.bottomRec[i] = rec
			aux.orangeToRec[i] = orangeToRec
		}
		if finite(diff) {
			out["td_yellow"][i] = boolNum(y)
			out["td_yellow_out"][i] = boolNum(prevYellow && !y)
			out["td_orange"][i] = boolNum(orange)
		}
		if finite(m20Change) && finite(o) && finite(h) && finite(volume[i]) && finite(prevV) {
			out["td_bottom_confirm"][i] = boolNum(bottom)
			out["td_weak_rec"][i] = boolNum(orangeToRec && !bottom)
		}
		yellow[i], prevYellow, prevOrange = y, y, orange
	}
	return yellow
}

func sourceBoxZ(out map[string][]float64, s *Series, high, low, close, volume []float64, aux *sourceChartAux) {
	upper := s.onTradingBars(sourceShift(s, high), func(x []float64) []float64 { return fnExtremum(x, 15, true) })
	lower := s.onTradingBars(sourceShift(s, low), func(x []float64) []float64 { return fnExtremum(x, 15, false) })
	prevMeanVolume := sourceMean(s, sourceShift(s, volume), 5)
	ma3, ma5, ma7 := sourceMean(s, close, 3), sourceMean(s, close, 5), sourceMean(s, close, 7)
	ma13, ma21 := sourceMean(s, close, 13), sourceMean(s, close, 21)
	out["boxz_upper"], out["boxz_lower"] = upper, lower
	if aux != nil {
		aux.volRatio5 = nanSlice(len(close))
	}
	anchor := math.NaN()
	for i, c := range close {
		// Publish the prior anchor, including on the bar that breaks below it.
		if finite(c) && finite(anchor) {
			out["boxz_frozen_upper"][i] = anchor
		}
		if finite(anchor) && (!finite(c) || c < anchor) {
			anchor = math.NaN()
		}
		if aux != nil && finite(volume[i]) && prevMeanVolume[i] > 0 {
			aux.volRatio5[i] = volume[i] / prevMeanVolume[i]
		}
		hi, lo := upper[i], lower[i]
		spread := math.NaN()
		if mn := min(ma3[i], ma5[i], ma7[i], ma13[i], ma21[i]); mn > 0 {
			mx := max(ma3[i], ma5[i], ma7[i], ma13[i], ma21[i])
			spread = mx / mn
			out["boxz_tight"][i] = boolNum(spread < 1.03)
		}
		if !finite(hi) || !finite(lo) || lo == 0 {
			continue
		}
		width := (hi - lo) / lo
		flat := width <= 0.2
		out["boxz_width_pct"][i] = sourceRound(width*1000, 1) / 10
		out["boxz_flat"][i] = boolNum(flat)
		if finite(c) && finite(volume[i]) && prevMeanVolume[i] > 0 {
			breakout := flat && c > hi && volume[i]/prevMeanVolume[i] > 2
			out["boxz_breakout"][i] = boolNum(breakout)
			if breakout {
				anchor = hi
			}
			if finite(spread) {
				out["boxz_resonance"][i] = boolNum(breakout && spread < 1.03)
			}
		}
	}
}

func sourceRawOrPrice(raw, price []float64, i int) float64 {
	if value := seriesValue(raw, i); finite(value) {
		return value
	}
	return seriesValue(price, i)
}

func sourcePreClose(s *Series, i int) float64 {
	pre := s.rawPrevClose
	if len(pre) == 0 {
		pre = s.PrevClose
	}
	if value := seriesValue(pre, i); finite(value) {
		return value
	}
	if s.strictPrevClose || i == 0 || finite(seriesValue(s.rawClose, i)) != finite(seriesValue(s.rawClose, i-1)) {
		return math.NaN()
	}
	return sourceRawOrPrice(s.rawClose, s.Close, i-1)
}

func sourcePerfectVolume(out map[string][]float64, s *Series, volume, amount []float64, yellow []bool) {
	const amountWindow = 250
	base, ma5 := sourceMean(s, amount, amountWindow), sourceMean(s, amount, 5)
	amountRange := fnToprange(amount)
	prevVolume := sourceShift(s, volume)
	vol5, vol10 := sourceMean(s, prevVolume, 5), sourceMean(s, prevVolume, 10)
	prevAmount := sourceShift(s, amount)
	weightedAmount := s.onTradingBars(amount, func(values []float64) []float64 {
		out := nanSlice(len(values))
		for i := 4; i < len(values); i++ {
			weighted := 0.0
			for k, value := range values[i-4 : i+1] {
				weighted += value * (float64(k+1) / 15)
			}
			out[i] = weighted
		}
		return out
	})
	heapPrev := math.NaN()
	lastAmountGap := -1
	for i, a := range amount {
		v, vp := volume[i], prevVolume[i]
		if finite(v) && vol10[i] > 0 {
			out["pvol_vol_ratio10"][i] = v / vol10[i]
		}
		ro := sourceRawOrPrice(s.rawOpen, s.Open, i)
		rc := sourceRawOrPrice(s.rawClose, s.Close, i)
		pre := sourcePreClose(s, i)
		sourceVolumeCodes(out, i, v, vp, ro, rc, pre, yellow[i])

		heap := math.NaN()
		if base[i] > 0 {
			heap = weightedAmount[i] / base[i]
			out["pvol_heap_wma5"][i] = heap
			out["pvol_heap_ma5"][i] = ma5[i] / base[i]
			out["pvol_is_heap"][i] = boolNum(heap > 2)
			if finite(heapPrev) {
				out["pvol_heap_wma5_up"][i] = boolNum(heap >= heapPrev)
			}
		}
		heapPrev = heap

		if !finite(a) {
			lastAmountGap = i
			continue
		}
		ap := prevAmount[i]
		if ap > 0 && finite(v) && vol5[i] > 0 {
			king := a/ap >= 2 && v/vol5[i] > 3
			if king {
				for _, past := range amount[max(0, i-amountWindow+1):i] {
					if finite(past) && past > a {
						king = false
						break
					}
				}
			}
			out["pvol_liang_wang"][i] = boolNum(king)
		}
		if i-lastAmountGap > 200 {
			out["pvol_amo_new_high"][i] = boolNum(amountRange[i] >= 200)
		}
	}
}

func sourceVolumeCodes(out map[string][]float64, i int, v, vp, open, close, pre float64, yellow bool) {
	validPrice := finite(pre) && finite(open) && finite(close)
	fake := validPrice && close < open && close > pre
	yin := validPrice && finite(v) && finite(vp) && close < pre && v > vp && !fake
	if validPrice {
		out["pvol_fake_yin"][i] = boolNum(fake)
		if finite(v) && finite(vp) {
			out["pvol_vol_yin"][i] = boolNum(yin && !yellow)
			out["pvol_vol_yin_y"][i] = boolNum(yin && yellow)
		}
	}
	if !finite(v) || !finite(vp) || vp <= 0 {
		return
	}
	ratio := v / vp
	out["pvol_vol_ratio1"][i] = ratio
	if validPrice {
		out["pvol_shrink"][i] = boolNum(!fake && !yin && ratio < 0.55)
		out["pvol_v5_up"][i] = boolNum(!fake && ratio >= 5 && close > pre)
		out["pvol_v5_dn"][i] = boolNum(!fake && ratio >= 5 && close < pre)
		out["pvol_v2_up"][i] = boolNum(!fake && ratio >= 1.9 && ratio < 5 && close > pre)
		out["pvol_v2_dn"][i] = boolNum(!fake && ratio >= 1.9 && ratio < 5 && close < pre)
	}
}

func sourceFish(out map[string][]float64, s *Series, high, low, volume, amount, turnover []float64, aux *sourceChartAux) {
	n := s.Len()
	wy1, costNum, costVol := nanSlice(n), nanSlice(n), nanSlice(n)
	for i, c := range s.Close {
		wy1[i] = (2*c + high[i] + low[i]) / 3
		if len(s.avgPrice) > 0 {
			if finite(c) && finite(volume[i]) && i < len(s.avgPrice) && finite(s.avgPrice[i]) && s.avgPrice[i] > 0 {
				costNum[i], costVol[i] = s.avgPrice[i]*volume[i], volume[i]
			}
			continue
		}
		raw := seriesValue(s.rawClose, i)
		if finite(c) && c > 0 && raw > 0 && finite(raw) && finite(amount[i]) && amount[i] > 0 &&
			finite(volume[i]) && volume[i] > 0 {
			// Archived Amount is yuan and Volume is hands. Apply the same
			// price factor as OHLC before calculating volume-weighted cost.
			avgPrice := (amount[i] / (100 * volume[i])) * (c / raw)
			if finite(avgPrice) {
				costNum[i], costVol[i] = avgPrice*volume[i], volume[i]
			}
		}
	}
	wy4 := sourceEMA(s, sourceEMA(s, sourceEMA(s, wy1, 3, 0), 3, 0), 3, 0)
	prevWY4 := sourceShift(s, wy4)
	xys0 := nanSlice(n)
	for i := 1; i < n; i++ {
		if finite(wy1[i]) && finite(wy4[i]) && finite(prevWY4[i]) && prevWY4[i] != 0 {
			xys0[i] = (wy4[i]/prevWY4[i] - 1) * 100
		}
	}
	xys1, xys2 := sourceMean(s, xys0, 2), sourceMean(s, xys0, 3)
	out["fish_gold"] = sourceFishGold(s, xys0, xys1, xys2)
	if aux != nil {
		aux.fishDead = make([]bool, n)
		prevDeadDiff := math.NaN()
		for i := range n {
			curDeadDiff := math.NaN()
			if finite(xys2[i]) && finite(xys1[i]) {
				curDeadDiff = sourceRound10(xys2[i] - xys1[i])
			}
			if finite(curDeadDiff) && finite(prevDeadDiff) && curDeadDiff > 0 && prevDeadDiff <= 0 {
				aux.fishDead[i] = true
			}
			prevDeadDiff = curDeadDiff
		}
		aux.cysEstimated = make([]bool, n)
		aux.cysAbove5 = make([]bool, n)
	}
	emaNum, emaVol := sourceEMA(s, costNum, 13, 0), sourceEMA(s, costVol, 13, 0)
	xyshsl := sourceEMA(s, turnover, 13, 52)
	costIncludesEstimated := false
	for i, c := range s.Close {
		if finite(wy1[i]) {
			out["fish_xys0"][i], out["fish_xys1"][i], out["fish_xys2"][i] = xys0[i], xys1[i], xys2[i]
		}
		sl := xyshsl[i]
		if finite(sl) {
			out["fish_xyshsl"][i] = sl
		}
		if finite(costNum[i]) && costNum[i] > 0 && i < len(s.avgPriceEstimated) && s.avgPriceEstimated[i] {
			costIncludesEstimated = true
		}
		if !finite(costNum[i]) || !finite(emaNum[i]) || emaVol[i] <= 0 {
			continue
		}
		cost := emaNum[i] / emaVol[i]
		if cost == 0 {
			continue
		}
		cys := (c/cost - 1) * 100
		out["fish_cys13"][i] = cys
		if aux != nil {
			aux.cysEstimated[i] = costIncludesEstimated
			aux.cysAbove5[i] = cys > 5
		}
		if !finite(out["fish_xys2"][i]) || !finite(sl) {
			continue
		}
		level := 0.0
		if cys > 5 {
			switch {
			case sl > 6.1:
				level = 4
			case sl > 3.8:
				level = 3
			case sl > 2.1:
				level = 2
			case sl > 1.8:
				level = 1
			}
		}
		out["fish_level"][i] = level
		out["fish_big_fish"][i] = boolNum(level >= 3)
	}
}

func sourceFishGold(s *Series, xys0, xys1, xys2 []float64) []float64 {
	out := nanSlice(s.Len())
	armed := false
	for i := range out {
		if !finite(xys0[i]) || !finite(xys1[i]) || !finite(xys2[i]) {
			armed = false
			continue
		}
		diff := sourceRound10(xys1[i] - xys2[i])
		ready := i >= 1 && finite(xys0[i-1]) && finite(xys1[i-1]) && finite(xys2[i-1]) &&
			finite(s.Close[i]) && finite(s.Close[i-1]) && finite(seriesValue(s.Open, i))
		gold := false
		if diff <= 0 {
			armed = true
		} else if diff >= 0.02 {
			if armed && ready {
				dx1 := sourceRound10(xys1[i] - xys1[i-1])
				dx0 := sourceRound10(xys0[i] - xys0[i-1])
				priceOK := s.Close[i] > s.Close[i-1] || s.Close[i] > s.Open[i]
				gold = dx1 >= 0.05 && dx0 >= 0.10 && priceOK
			}
			armed = false
		}
		if ready {
			out[i] = boolNum(gold)
		}
	}
	return out
}
