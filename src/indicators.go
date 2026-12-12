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
