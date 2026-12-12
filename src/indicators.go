package main

import "math"

// Pure routines from guanlan-data a436361b. See README for sources.
func finite(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) }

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

// BreadthBin 一个涨跌档位。Direction 供前端上色：up / flat / down。
type BreadthBin struct {
	Key       string `json:"key"`
	Label     string `json:"label"`
	Direction string `json:"direction"`
	Count     int    `json:"count"`
}

type breadthBinDef struct {
	key   string
	label string
	dir   string
}

// 顺序即展示顺序；与益盟「实时涨跌监控」的 11 行一致。
var msBreadthBinDefs = []breadthBinDef{
	{"limit_up", "涨停", "up"},
	{"gt7", ">7%", "up"},
	{"5_7", "5%~7%", "up"},
	{"2_5", "2%~5%", "up"},
	{"0_2", "0%~2%", "up"},
	{"flat", "0%", "flat"},
	{"0_n2", "0%~-2%", "down"},
	{"n2_n5", "-2%~-5%", "down"},
	{"n5_n7", "-5%~-7%", "down"},
	{"lt_n7", "<-7%", "down"},
	{"limit_down", "跌停", "down"},
}

// msBreadthBinIndex 把一只非停牌股票落到 11 档之一。
// 边界取「上含下不含」的习惯：7% 落 5~7，5% 落 2~5，2% 落 0~2，0 落平盘；
// 负侧对称：-2% 落 0~-2，-5% 落 -2~-5，-7% 落 -5~-7。
func msBreadthBinIndex(pct float64, limitUp, limitDown bool) int {
	if limitUp {
		return 0
	}
	if limitDown {
		return 10
	}
	switch {
	case pct > 7:
		return 1
	case pct > 5:
		return 2
	case pct > 2:
		return 3
	case pct > 0:
		return 4
	case pct == 0:
		return 5
	case pct >= -2:
		return 6
	case pct >= -5:
		return 7
	case pct >= -7:
		return 8
	default:
		return 9
	}
}

func msBreadthBins(counts []int) []BreadthBin {
	out := make([]BreadthBin, len(msBreadthBinDefs))
	for i, d := range msBreadthBinDefs {
		c := 0
		if i < len(counts) {
			c = counts[i]
		}
		out[i] = BreadthBin{Key: d.key, Label: d.label, Direction: d.dir, Count: c}
	}
	return out
}
func nanSlice(n int) []float64 {
	out := make([]float64, n)
	for i := range out {
		out[i] = math.NaN()
	}
	return out
}
func calcMACD(closes []float64, fast, slow, signal int) (difOut, deaOut, histOut []float64) {
	n := len(closes)
	difOut = nanSlice(n)
	deaOut = nanSlice(n)
	histOut = nanSlice(n)
	if n == 0 {
		return
	}
	af := 2.0 / float64(fast+1)
	as := 2.0 / float64(slow+1)
	ag := 2.0 / float64(signal+1)
	started := false
	poisoned := false
	validBars := 0
	emaF, emaS := 0.0, 0.0
	deaInit := false
	dea := 0.0
	for i := 0; i < n; i++ {
		if math.IsNaN(closes[i]) {
			if started {
				poisoned = true
			}
			continue
		}
		if poisoned {
			continue
		}
		if !started {
			emaF = closes[i]
			emaS = closes[i]
			started = true
			validBars = 1
		} else {
			emaF += af * (closes[i] - emaF)
			emaS += as * (closes[i] - emaS)
			validBars++
		}
		if validBars < slow {
			continue
		}
		dif := emaF - emaS
		if !deaInit {
			dea = dif
			deaInit = true
		} else {
			dea += ag * (dif - dea)
		}
		difOut[i] = dif
		deaOut[i] = dea
		histOut[i] = 2 * (dif - dea)
	}
	return
}

// calcKDJ 与前端 panels/dayk/indicators.ts 逐根同口径：K/D 初值 50，前 n-1 根输出 NaN。
// 起算后遇到缺口交易日（NaN），后续输出维持 NaN，避免跨缺口污染递推。
func calcKDJ(highs, lows, closes []float64, kn, m1, m2 int) (kOut, dOut, jOut []float64) {
	n := len(closes)
	kOut = nanSlice(n)
	dOut = nanSlice(n)
	jOut = nanSlice(n)
	if n < kn {
		return
	}
	prevK, prevD := 50.0, 50.0
	started := false
	poisoned := false
	for i := kn - 1; i < n; i++ {
		if poisoned {
			continue
		}
		hhv := math.Inf(-1)
		llv := math.Inf(1)
		valid := !math.IsNaN(closes[i])
		for j := i - kn + 1; j <= i && valid; j++ {
			if math.IsNaN(highs[j]) || math.IsNaN(lows[j]) {
				valid = false
				break
			}
			if highs[j] > hhv {
				hhv = highs[j]
			}
			if lows[j] < llv {
				llv = lows[j]
			}
		}
		if !valid {
			if started {
				poisoned = true
			}
			continue
		}
		started = true
		rsv := 50.0
		if hhv != llv {
			rsv = ((closes[i] - llv) / (hhv - llv)) * 100
		}
		kVal := (float64(m1-1)*prevK + rsv) / float64(m1)
		dVal := (float64(m2-1)*prevD + kVal) / float64(m2)
		prevK, prevD = kVal, dVal
		kOut[i] = kVal
		dOut[i] = dVal
		jOut[i] = 3*kVal - 2*dVal
	}
	return
}

func calcRSI(closes []float64, period int) []float64 {
	n := len(closes)
	out := nanSlice(n)
	if n <= period {
		return out
	}
	first := -1
	for i := 0; i < n; i++ {
		if !math.IsNaN(closes[i]) {
			first = i
			break
		}
	}
	if first < 0 || first+period >= n {
		return out
	}
	var gainSum, lossSum float64
	for i := first + 1; i <= first+period; i++ {
		if math.IsNaN(closes[i]) || math.IsNaN(closes[i-1]) {
			return out
		}
		diff := closes[i] - closes[i-1]
		if diff > 0 {
			gainSum += diff
		} else {
			lossSum -= diff
		}
	}
	avgGain := gainSum / float64(period)
	avgLoss := lossSum / float64(period)
	for i := first + period; i < n; i++ {
		if i > first+period {
			if math.IsNaN(closes[i]) || math.IsNaN(closes[i-1]) {
				return out
			}
			diff := closes[i] - closes[i-1]
			g, l := 0.0, 0.0
			if diff > 0 {
				g = diff
			} else {
				l = -diff
			}
			avgGain = (avgGain*float64(period-1) + g) / float64(period)
			avgLoss = (avgLoss*float64(period-1) + l) / float64(period)
		}
		if avgGain+avgLoss == 0 {
			out[i] = 50
		} else {
			out[i] = 100 * avgGain / (avgGain + avgLoss)
		}
	}
	return out
}
func fnSMA(x []float64, k int) []float64 {
	n := len(x)
	out := nanSlice(n)
	sum := 0.0
	nans := 0
	for i := 0; i < n; i++ {
		if math.IsNaN(x[i]) {
			nans++
		} else {
			sum += x[i]
		}
		if i >= k {
			old := x[i-k]
			if math.IsNaN(old) {
				nans--
			} else {
				sum -= old
			}
		}
		if i >= k-1 && nans == 0 {
			out[i] = sum / float64(k)
		}
	}
	return out
}
