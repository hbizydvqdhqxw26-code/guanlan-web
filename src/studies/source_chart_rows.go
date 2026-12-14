package screener

import (
	"math"
	"slices"
	"strings"
	"time"
)

// SourceIndicatorRow is the chart-facing four-group source indicator row
// computed by Go single-source engine (reusing computeSourceIndicatorBarsWithAux).
type SourceIndicatorRow struct {
	Overview *QuoteWindowSummary `json:"overview,omitempty"`
	// 均线骨架
	MA5  *float64 `json:"ma5"`
	MA10 *float64 `json:"ma10"`
	MA20 *float64 `json:"ma20"`
	// ① 顶底信号
	IsYellow      bool   `json:"isYellow"`
	YellowOut     bool   `json:"yellowOut"`
	IsOrange      bool   `json:"isOrange"`
	BottomRec     bool   `json:"bottomRec"`
	OrangeToRec   bool   `json:"orangeToRec"`
	BottomConfirm bool   `json:"bottomConfirm"`
	WeakRec       bool   `json:"weakRec"`
	TDText        string `json:"tdText"`
	// ② 横盘突破 Z
	BoxUpper    *float64 `json:"boxUpper"`
	BoxLower    *float64 `json:"boxLower"`
	BoxWidthPct *float64 `json:"boxWidthPct"`
	VolRatio5   *float64 `json:"volRatio5"`
	FrozenUpper *float64 `json:"frozenUpper"`
	IsFlat      bool     `json:"isFlat"`
	IsTight     bool     `json:"isTight"`
	IsBreakout  bool     `json:"isBreakout"`
	IsResonance bool     `json:"isResonance"`
	BoxText     string   `json:"boxText"`
	// ③ 完美量能 + WMA5 堆量
	VolCode         string   `json:"volCode"`
	IsV5Dn          bool     `json:"isV5Dn"`
	IsV2Dn          bool     `json:"isV2Dn"`
	IsVolYin        bool     `json:"isVolYin"`
	IsVolYinY       bool     `json:"isVolYinY"`
	HeapWma5        *float64 `json:"heapWma5"`
	HeapWma5Up      bool     `json:"heapWma5Up"`
	IsHeapWma5      bool     `json:"isHeapWma5"`
	HeapMa5         *float64 `json:"heapMa5"`
	HeapStatus      string   `json:"heapStatus"`
	IsLiangWang     bool     `json:"isLiangWang"`
	LiangWangStatus string   `json:"liangWangStatus,omitempty"`
	IsAmoNewHigh    bool     `json:"isAmoNewHigh"`
	VolText         string   `json:"volText"`
	PredictedVolume *float64 `json:"predictedVolume,omitempty"` // display only, in the input volume unit
	// ④ 捕捞季节
	Xys0           *float64 `json:"xys0"`
	Xys1           *float64 `json:"xys1"`
	Xys2           *float64 `json:"xys2"`
	FishGold       bool     `json:"fishGold"`
	Cys13          *float64 `json:"cys13"`
	CysEstimated   bool     `json:"cysEstimated"`
	CysStatus      string   `json:"cysStatus"`
	Xyshsl         *float64 `json:"xyshsl"`
	FishLevel      int      `json:"fishLevel"`
	FishTierStatus string   `json:"fishTierStatus"`
	FishText       string   `json:"fishText"`
	// 主图 4 类极简节点标
	Marks []string `json:"marks"`
}

// SourceIndicatorOptions configures period, price basis, and verified QFQ fencing
// when computing chart-facing four-group source indicators.
type SourceIndicatorOptions struct {
	Period       string // "101" (daily, default), "102", "103", "1".."60"
	Synthetic    bool
	PriceBasis   string    // "qfq" (default), "provider-qfq", "display-only", "index", "board", "etf"
	VerifiedFrom int       // inclusive start index for provider-qfq verification fence
	VerifiedEnd  int       // exclusive end index for provider-qfq verification fence (0 or >= len means full)
	TradingDay   bool      // certified by the caller from the session calendar
	Now          time.Time // zero means historical/offline; never changes the real volume series
}

func validChartOHLC(o, h, l, c float64) bool {
	if !finite(c) || c <= 0 {
		return false
	}
	if (finite(o) && o < 0) || (finite(h) && h < 0) || (finite(l) && l < 0) {
		return false
	}
	if finite(h) && finite(l) && h > 0 && l > 0 && h < l {
		return false
	}
	return true
}

// ComputeChartSourceIndicators accepts raw bars from callers without a prepared series.
func ComputeChartSourceIndicators(code string, bars []BarInput, opts SourceIndicatorOptions) []SourceIndicatorRow {
	return NewSeriesFromBars(code, bars).ChartSourceIndicators(opts)
}

// Reuse the chart's input. Masking invalid bars must not change the candles
// or other readers' formulas.
func (s *Series) ChartSourceIndicators(opts SourceIndicatorOptions) []SourceIndicatorRow {
	n := s.Len()
	if n == 0 {
		return []SourceIndicatorRow{}
	}
	period := opts.Period
	if period == "" {
		period = "101"
	}
	basis := opts.PriceBasis
	if basis == "" {
		basis = "qfq"
	}
	verifiedFrom := opts.VerifiedFrom
	verifiedEnd := opts.VerifiedEnd
	if verifiedEnd <= 0 || verifiedEnd > n {
		verifiedEnd = n
	}
	if verifiedFrom < 0 {
		verifiedFrom = 0
	}
	if verifiedFrom > verifiedEnd {
		verifiedFrom = verifiedEnd
	}
	hasIncompleteBasis := basis == "provider-qfq" && (verifiedFrom > 0 || verifiedEnd < n)

	shared := s
	lastDate := ""
	for i, date := range s.Dates {
		badDate := date != "" && lastDate != "" && date <= lastDate
		if !badDate && date != "" {
			lastDate = date
		}
		bad := badDate || !validChartOHLC(s.Open[i], s.High[i], s.Low[i], s.Close[i])
		if !bad && !(hasIncompleteBasis && (i < verifiedFrom || i >= verifiedEnd)) {
			continue
		}
		if s == shared {
			s = shared.sliceBars(0, n)
			s.Open, s.High, s.Low, s.Close = slices.Clone(s.Open), slices.Clone(s.High), slices.Clone(s.Low), slices.Clone(s.Close)
			s.avgPrice, s.MarketGap = slices.Clone(s.avgPrice), slices.Clone(s.MarketGap)
		}
		s.Open[i], s.High[i], s.Low[i], s.Close[i] = math.NaN(), math.NaN(), math.NaN(), math.NaN()
		if len(s.avgPrice) > i {
			s.avgPrice[i] = math.NaN()
		}
		if bad {
			if s.MarketGap == nil {
				s.MarketGap = make([]bool, n)
			}
			s.MarketGap[i] = true
		}
	}
	turnover := evalIdent("turnover", s)
	aux := &sourceChartAux{}
	calc := computeSourceIndicatorBarsWithAux(s, turnover, aux)

	rows := make([]SourceIndicatorRow, n)
	vol := alignedValues(s.Volume, n)
	amt := alignedValues(s.Amount, n)
	hasAmountGap := false
	lastAmountGap := 0
	hasTurnoverGap := false
	lastTurnoverGap := 0

	for i := range n {
		if !finite(amt[i]) {
			hasAmountGap = true
			lastAmountGap = i
		}
		if !finite(turnover[i]) {
			hasTurnoverGap = true
			lastTurnoverGap = i
		}

		c := s.Close[i]
		low := s.Low[i]
		m5, m10, m20 := aux.ma5[i], aux.ma10[i], aux.ma20[i]
		isYellow := calc["td_yellow"][i] == 1
		yellowOut := calc["td_yellow_out"][i] == 1
		isOrange := calc["td_orange"][i] == 1
		bottomRec := aux.bottomRec[i]
		orangeToRec := aux.orangeToRec[i]
		bottomConfirm := calc["td_bottom_confirm"][i] == 1
		weakRec := calc["td_weak_rec"][i] == 1

		// ① 顶底信号文字
		var pTd []string
		if !finite(m10) {
			pTd = append(pTd, "预热")
		} else {
			if isYellow {
				pTd = append(pTd, "顶·黄K")
			} else if yellowOut {
				pTd = append(pTd, "顶·黄转出")
			}
			if isOrange {
				pTd = append(pTd, "底·蓝K")
			} else if bottomConfirm {
				pTd = append(pTd, "底确认(橙转+MA20上↑)")
			} else if orangeToRec {
				pTd = append(pTd, "底·弱反抽(未站稳MA20↑)")
			} else if bottomRec {
				pTd = append(pTd, "底·恢复")
			}
			if finite(m20) && finite(c) {
				if c > m20 && aux.ma20Up[i] {
					pTd = append(pTd, "MA20上↑")
				} else if c > m20 {
					pTd = append(pTd, "MA20上")
				} else {
					pTd = append(pTd, "MA20下")
				}
			}
		}

		// ② 横盘突破 Z
		boxUpper := calc["boxz_upper"][i]
		boxLower := calc["boxz_lower"][i]
		boxWidthPct := calc["boxz_width_pct"][i]
		frozenUpper := calc["boxz_frozen_upper"][i]
		isFlat := calc["boxz_flat"][i] == 1
		isTight := calc["boxz_tight"][i] == 1
		isBreakout := calc["boxz_breakout"][i] == 1
		isResonance := calc["boxz_resonance"][i] == 1
		var volRatio5Rounded *float64
		if finite(aux.volRatio5[i]) {
			v := sourceRound(aux.volRatio5[i], 100)
			volRatio5Rounded = &v
		}

		fb := ""
		if finite(frozenUpper) && finite(c) {
			switch {
			case c < frozenUpper:
				fb = "收回原位下方"
			case c == frozenUpper:
				fb = "收平原位"
			case finite(low) && low <= frozenUpper:
				fb = "回踩后收在原位上"
			default:
				fb = "全天在原位上"
			}
		}
		var pBox []string
		if !finite(boxUpper) {
			pBox = append(pBox, "预热")
		} else {
			if isResonance {
				pBox = append(pBox, "◆共振突破")
			} else if isBreakout {
				pBox = append(pBox, "☆突破")
			} else {
				if isFlat {
					pBox = append(pBox, "横盘(≤20%)")
				}
				if isTight {
					pBox = append(pBox, "五线粘合")
				}
				if finite(c) && c > boxUpper {
					pBox = append(pBox, "收过15日高")
				}
			}
			if fb != "" {
				pBox = append(pBox, fb)
			}
		}

		// ③ 完美量能 + WMA5 堆量
		vi := vol[i]
		vRatioPrev := calc["pvol_vol_ratio1"][i]
		rc := sourceRawOrPrice(s.rawClose, s.Close, i)
		preI := sourcePreClose(s, i)
		fakeYin := calc["pvol_fake_yin"][i] == 1
		isV5Dn := calc["pvol_v5_dn"][i] == 1
		isV2Dn := calc["pvol_v2_dn"][i] == 1
		isVolYin := calc["pvol_vol_yin"][i] == 1
		isVolYinY := calc["pvol_vol_yin_y"][i] == 1
		volYin := isVolYin || isVolYinY
		heapWma5 := calc["pvol_heap_wma5"][i]
		heapMa5 := calc["pvol_heap_ma5"][i]
		heapWma5Up := calc["pvol_heap_wma5_up"][i] == 1
		isHeapWma5 := calc["pvol_is_heap"][i] == 1
		isLiangWang := calc["pvol_liang_wang"][i] == 1
		isAmoNewHigh := calc["pvol_amo_new_high"][i] == 1
		liangWangStatus := "missing"
		if finite(calc["pvol_liang_wang"][i]) && (!hasAmountGap || i-lastAmountGap >= 250) {
			liangWangStatus = "warming"
			if i >= 249 {
				liangWangStatus = "ok"
			}
		}

		heapStatus := "warming"
		if finite(heapWma5) {
			heapStatus = "ok"
		} else if i >= 249 || (hasAmountGap && i-lastAmountGap < 250) {
			heapStatus = "missing"
		}

		volCode := "norm"
		var pVol []string
		if finite(vRatioPrev) {
			if vRatioPrev >= 5 {
				if finite(preI) && finite(rc) {
					switch {
					case rc > preI:
						volCode = "v5_up"
						pVol = append(pVol, "五倍量涨")
					case rc < preI:
						volCode = "v5_dn"
						pVol = append(pVol, "五倍量跌")
					default:
						pVol = append(pVol, "五倍量")
					}
				} else {
					pVol = append(pVol, "五倍量")
				}
			} else if vRatioPrev >= 1.9 {
				if finite(preI) && finite(rc) {
					switch {
					case rc > preI:
						volCode = "v2_up"
						pVol = append(pVol, "二倍量涨")
					case rc < preI:
						volCode = "v2_dn"
						pVol = append(pVol, "二倍量跌")
					default:
						pVol = append(pVol, "二倍量")
					}
				} else {
					pVol = append(pVol, "二倍量")
				}
			} else if vRatioPrev < 0.55 {
				volCode = "shrink"
				pVol = append(pVol, "缩倍量")
			}
		}
		if fakeYin {
			volCode = "fake_yin"
			pVol = append(pVol, "假阴真阳")
		} else if volYin {
			if isYellow {
				volCode = "vol_yin_y"
			} else if volCode != "v5_dn" && volCode != "v2_dn" {
				volCode = "vol_yin"
			}
			if isYellow {
				pVol = append(pVol, "黄K放量阴线")
			} else {
				pVol = append(pVol, "放量阴线")
			}
		}
		if isLiangWang {
			pVol = append(pVol, "250 日量王")
		} else if isHeapWma5 {
			if heapWma5Up {
				pVol = append(pVol, "加权堆量↑")
			} else {
				pVol = append(pVol, "加权堆量↓")
			}
		}
		if isAmoNewHigh {
			pVol = append(pVol, "AMO新高")
		}
		if finite(turnover[i]) {
			if turnover[i] > 40 {
				pVol = append(pVol, "换手>40%")
			} else if turnover[i] > 25 {
				pVol = append(pVol, "换手>25%")
			}
		}
		volText := "常规量"
		if !finite(vi) {
			volText = "缺成交量"
		} else if len(pVol) > 0 {
			volText = strings.Join(pVol, "·")
		}

		// ④ 捕捞季节
		x0, x1, x2 := calc["fish_xys0"][i], calc["fish_xys1"][i], calc["fish_xys2"][i]
		fishGold := calc["fish_gold"][i] == 1
		fishDead := aux.fishDead[i]
		cys := calc["fish_cys13"][i]
		sl := calc["fish_xyshsl"][i]
		cysStatus := "missing"
		if finite(cys) {
			cysStatus = "ok"
		}
		fishTierStatus := "missing"
		if finite(cys) {
			if finite(sl) {
				fishTierStatus = "ok"
			} else if hasTurnoverGap && i-lastTurnoverGap < 52 {
				fishTierStatus = "missing"
			} else {
				fishTierStatus = "warming"
			}
		}

		var pFish []string
		fishLevel := 0
		if !finite(x2) {
			pFish = append(pFish, "预热")
		} else {
			if fishGold {
				pFish = append(pFish, "金叉")
			} else if fishDead {
				pFish = append(pFish, "死叉")
			} else if finite(x1) && x1 >= x2 {
				pFish = append(pFish, "动量上")
			} else {
				pFish = append(pFish, "动量下")
			}
			// 直接消费共享原式用未舍入 CYS13/XYSHSL 算出的 fish_level，保证图表与选股器 100% 同档位
			if finite(calc["fish_level"][i]) {
				fishLevel = int(calc["fish_level"][i])
			}
			switch fishLevel {
			case 4:
				pFish = append(pFish, "绿柱(>6.1)")
			case 3:
				pFish = append(pFish, "大鱼(>3.8)")
			case 2:
				pFish = append(pFish, "青柱(>2.1)")
			case 1:
				pFish = append(pFish, "蓝柱(>1.8)")
			default:
				if aux.cysAbove5[i] {
					pFish = append(pFish, "CYS13>5")
				}
			}
		}

		marks := []string{}
		if isResonance {
			marks = append(marks, "◆共振")
		} else if isBreakout {
			marks = append(marks, "☆突破")
		}
		if yellowOut {
			marks = append(marks, "黄转出")
		}
		if bottomConfirm {
			marks = append(marks, "底确认")
		}

		tdText := "—"
		if len(pTd) > 0 {
			tdText = strings.Join(pTd, "·")
		}
		boxText := "—"
		if len(pBox) > 0 {
			boxText = strings.Join(pBox, "·")
		}

		row := SourceIndicatorRow{
			MA5:             optFloatPtr(m5),
			MA10:            optFloatPtr(m10),
			MA20:            optFloatPtr(m20),
			IsYellow:        isYellow,
			YellowOut:       yellowOut,
			IsOrange:        isOrange,
			BottomRec:       bottomRec,
			OrangeToRec:     orangeToRec,
			BottomConfirm:   bottomConfirm,
			WeakRec:         weakRec,
			TDText:          tdText,
			BoxUpper:        optFloatPtr(boxUpper),
			BoxLower:        optFloatPtr(boxLower),
			BoxWidthPct:     optFloatPtr(boxWidthPct),
			VolRatio5:       volRatio5Rounded,
			FrozenUpper:     optFloatPtr(frozenUpper),
			IsFlat:          isFlat,
			IsTight:         isTight,
			IsBreakout:      isBreakout,
			IsResonance:     isResonance,
			BoxText:         boxText,
			VolCode:         volCode,
			IsV5Dn:          isV5Dn,
			IsV2Dn:          isV2Dn,
			IsVolYin:        isVolYin,
			IsVolYinY:       isVolYinY,
			HeapWma5:        optFloatPtr(sourceRound(heapWma5, 100)),
			HeapWma5Up:      heapWma5Up,
			IsHeapWma5:      isHeapWma5,
			HeapMa5:         optFloatPtr(sourceRound(heapMa5, 100)),
			HeapStatus:      heapStatus,
			IsLiangWang:     isLiangWang,
			LiangWangStatus: liangWangStatus,
			IsAmoNewHigh:    isAmoNewHigh,
			VolText:         volText,
			Xys0:            optFloatPtr(x0),
			Xys1:            optFloatPtr(x1),
			Xys2:            optFloatPtr(x2),
			FishGold:        fishGold,
			Cys13:           optFloatPtr(sourceRound(cys, 100)),
			CysEstimated:    aux.cysEstimated[i],
			CysStatus:       cysStatus,
			Xyshsl:          optFloatPtr(sourceRound(sl, 100)),
			FishLevel:       fishLevel,
			FishTierStatus:  fishTierStatus,
			FishText:        strings.Join(pFish, "·"),
			Marks:           marks,
		}

		if basis != "qfq" && basis != "provider-qfq" {
			row = guardChartPriceStudies(row, basis)
		} else if hasIncompleteBasis && (i < verifiedFrom || i >= verifiedEnd) {
			row = guardChartPriceStudies(row, "display-only")
			if i < verifiedFrom {
				row.FishText = "该段前复权未核验"
			} else {
				row.FishText = "当日原价待核验"
			}
		}

		if period != "101" || opts.Synthetic {
			row = guardChartNonDaily(row, opts.Synthetic)
		}

		rows[i] = row
	}
	if opts.Period == "101" && !opts.Synthetic && !opts.Now.IsZero() && finite(vol[n-1]) && vol[n-1] > 0 {
		localNow := opts.Now.In(time.FixedZone("CST", 8*3600))
		minute := localNow.Hour()*60 + localNow.Minute()

		date := s.Dates[n-1]
		if len(date) >= len(time.DateOnly) && date[:len(time.DateOnly)] == localNow.Format(time.DateOnly) &&
			minute >= 570 && minute < 900 && opts.TradingDay {
			elapsed := min(120, minute-570) + max(0, minute-780)
			if elapsed == 0 {
				elapsed = 1
			}
			if elapsed >= 1 && elapsed < 240 {
				pred := math.Round(vol[n-1] * 243.0 / (float64(elapsed) + 3.0))
				if finite(pred) && pred > 0 && pred >= vol[n-1] {
					rows[n-1].PredictedVolume = &pred
				}
			}
		}
	}
	populateQuoteWindowSummaries(rows, s, period)
	return rows
}

func optFloatPtr(v float64) *float64 {
	if !finite(v) {
		return nil
	}
	cp := v
	return &cp
}

func guardChartPriceStudies(row SourceIndicatorRow, priceBasis string) SourceIndicatorRow {
	keepPriceSignals := priceBasis == "index" || priceBasis == "board"
	isETF := priceBasis == "etf"
	if !keepPriceSignals {
		row.IsYellow = false
		row.YellowOut = false
		row.IsOrange = false
		row.BottomRec = false
		row.OrangeToRec = false
		row.BottomConfirm = false
		row.WeakRec = false
		row.TDText = "—"
	}
	row.BoxUpper = nil
	row.BoxLower = nil
	row.BoxWidthPct = nil
	row.VolRatio5 = nil
	row.FrozenUpper = nil
	row.IsFlat = false
	row.IsTight = false
	row.IsBreakout = false
	row.IsResonance = false
	row.BoxText = "—"
	marks := []string{}
	if keepPriceSignals {
		for _, mark := range row.Marks {
			if mark != "◆共振" && mark != "☆突破" {
				marks = append(marks, mark)
			}
		}
	}
	row.Marks = marks
	if !keepPriceSignals {
		if row.VolCode == "vol_yin_y" {
			switch {
			case row.IsV5Dn:
				row.VolCode = "v5_dn"
			case row.IsV2Dn:
				row.VolCode = "v2_dn"
			default:
				row.VolCode = "vol_yin"
			}
		}
		row.IsVolYin = row.IsVolYin || row.IsVolYinY
		row.IsVolYinY = false
		row.VolText = strings.ReplaceAll(row.VolText, "黄K放量阴线", "放量阴线")
		row.Xys0 = nil
		row.Xys1 = nil
		row.Xys2 = nil
		row.FishGold = false
	}
	row.Cys13 = nil
	row.CysEstimated = false
	row.CysStatus = "not-applicable"
	row.Xyshsl = nil
	row.FishLevel = 0
	row.FishTierStatus = "not-applicable"
	if keepPriceSignals {
		parts := []string{}
		for _, part := range strings.Split(row.FishText, "·") {
			if part != "CYS13>5" && !isFishTierLabel(part) && part != "" {
				parts = append(parts, part)
			}
		}
		row.FishText = strings.Join(parts, "·")
	} else if isETF {
		row.FishText = "—"
	} else {
		row.FishText = "需前复权输入"
	}
	return row
}

func isFishTierLabel(part string) bool {
	return strings.HasPrefix(part, "蓝柱") ||
		strings.HasPrefix(part, "青柱") ||
		strings.HasPrefix(part, "大鱼") ||
		strings.HasPrefix(part, "绿柱")
}

func guardChartNonDaily(row SourceIndicatorRow, synthetic bool) SourceIndicatorRow {
	var cleanVol []string
	for _, p := range strings.Split(row.VolText, "·") {
		if p == "" || strings.HasPrefix(p, "加权堆量") || p == "量王" || p == "250 日量王" || p == "AMO新高" || strings.HasPrefix(p, "换手>") {
			continue
		}
		cleanVol = append(cleanVol, p)
	}
	var cleanFish []string
	hasCysTag := false
	for _, p := range strings.Split(row.FishText, "·") {
		if p == "" || isFishTierLabel(p) || (synthetic && p == "CYS13>5") {
			continue
		}
		if p == "CYS13>5" {
			hasCysTag = true
		}
		cleanFish = append(cleanFish, p)
	}
	if !synthetic && row.Cys13 != nil && *row.Cys13 > 5 && !hasCysTag {
		cleanFish = append(cleanFish, "CYS13>5")
	}

	row.HeapWma5 = nil
	row.HeapWma5Up = false
	row.IsHeapWma5 = false
	row.HeapMa5 = nil
	row.HeapStatus = "not-applicable"
	row.IsLiangWang = false
	row.LiangWangStatus = "not-applicable"
	row.IsAmoNewHigh = false
	if len(cleanVol) > 0 {
		row.VolText = strings.Join(cleanVol, "·")
	} else {
		row.VolText = "常规量"
	}
	row.FishLevel = 0
	row.FishTierStatus = "not-applicable"
	if synthetic {
		row.Cys13 = nil
		row.CysEstimated = false
		row.CysStatus = "not-applicable"
	}
	if len(cleanFish) > 0 {
		row.FishText = strings.Join(cleanFish, "·")
	} else {
		row.FishText = "—"
	}
	return row
}
