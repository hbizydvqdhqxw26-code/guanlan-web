package screener

import (
	"fmt"
	"math"
)

// Defaults and period floors follow superchartShowroom/extendedIndicators.ts.
// Zero arguments use all defaults; explicit parameters supply the full list.
type chartStudy struct {
	defaults  []float64
	minPeriod int
	recursive bool
}

var chartStudies = map[string]chartStudy{
	"vwap": {[]float64{20}, 1, false}, "bbi": {[]float64{3, 6, 12, 24}, 1, false},
	"donchian_up": {[]float64{20}, 2, false}, "donchian_mid": {[]float64{20}, 2, false},
	"donchian_dn": {[]float64{20}, 2, false},
	"sar":         {[]float64{0.02, 0.2}, 0, true},
	"supertrend":  {[]float64{10, 3}, 1, true}, "supertrend_dir": {[]float64{10, 3}, 1, true},
	"wr": {[]float64{10}, 2, false}, "cci": {[]float64{14}, 2, false},
	"atr": {[]float64{14}, 1, true}, "obv": {nil, 0, true},
	"dmi_pdi": {[]float64{14}, 2, true}, "dmi_mdi": {[]float64{14}, 2, true},
	"dmi_adx": {[]float64{14}, 2, true},
	"bias":    {[]float64{6}, 1, false}, "roc": {[]float64{12}, 1, false},
	"vr": {[]float64{26}, 2, false},
}

func (d chartStudy) requiredBars(c callNode) (int, error) {
	if len(c.args) != 0 && len(c.args) != len(d.defaults) {
		return 0, fmt.Errorf("%s 需要 0 或 %d 个参数", c.name, len(d.defaults))
	}
	for i, arg := range c.args {
		switch {
		case c.name == "sar", i == 1 && (c.name == "supertrend" || c.name == "supertrend_dir"):
			v, err := constFloat(arg, c.name)
			if err != nil {
				return 0, err
			}
			if v <= 0 {
				return 0, fmt.Errorf("%s 的步长和倍数参数必须大于 0", c.name)
			}
		default:
			if _, err := constInt(arg, c.name, d.minPeriod, 500); err != nil {
				return 0, err
			}
		}
	}
	p := d.params(c)
	n := 1
	switch c.name {
	case "obv":
	case "sar":
		n = 2
	case "bbi":
		n = int(max(p[0], p[1], p[2], p[3]))
	case "dmi_adx":
		n = 2 * int(p[0])
	case "dmi_pdi", "dmi_mdi", "roc", "vr":
		n = int(p[0]) + 1
	default:
		n = int(p[0])
	}
	if d.recursive {
		n = max(n, cumulativeHistoryBars)
	}
	return n, nil
}

func (d chartStudy) params(c callNode) []float64 {
	if len(c.args) == 0 {
		return d.defaults
	}
	out := make([]float64, len(c.args))
	for i, arg := range c.args {
		out[i] = arg.(numNode).val
		if c.name != "sar" && (i != 1 || c.name != "supertrend" && c.name != "supertrend_dir") {
			out[i] = math.Round(out[i])
		}
	}
	return out
}

func (d chartStudy) eval(c callNode, s *Series) []float64 {
	base, start := s, 0
	if d.recursive {
		base, start = s.historySpan()
	}
	out := evalChartStudy(c.name, base, d.params(c))
	return out[start : start+s.Len()]
}

func evalChartStudy(name string, s *Series, params []float64) []float64 {
	switch name {
	case "obv":
		return chartOBV(s)
	case "sar":
		return chartSAR(s, params[0], params[1])
	case "bbi":
		m1, m2 := fnSMA(s.Close, int(params[0])), fnSMA(s.Close, int(params[1]))
		m3, m4 := fnSMA(s.Close, int(params[2])), fnSMA(s.Close, int(params[3]))
		for i := range m1 {
			m1[i] = (m1[i] + m2[i] + m3[i] + m4[i]) / 4
		}
		return m1
	}
	p := int(params[0])
	switch name {
	case "vwap":
		return chartVWAP(s, p)
	case "donchian_up":
		return fnExtremum(alignedValues(s.High, s.Len()), p, true)
	case "donchian_dn":
		return fnExtremum(alignedValues(s.Low, s.Len()), p, false)
	case "donchian_mid", "wr":
		hi := fnExtremum(alignedValues(s.High, s.Len()), p, true)
		lo := fnExtremum(alignedValues(s.Low, s.Len()), p, false)
		for i, c := range s.Close {
			if name == "donchian_mid" {
				hi[i] = (hi[i] + lo[i]) / 2
			} else if finite(hi[i]) && finite(lo[i]) && finite(c) {
				if hi[i] > lo[i] {
					hi[i] = -(hi[i] - c) / (hi[i] - lo[i]) * 100
				} else {
					hi[i] = -50
				}
			} else {
				hi[i] = math.NaN()
			}
		}
		return hi
	case "atr":
		return chartATR(s, p)
	case "supertrend", "supertrend_dir":
		line, dir := chartSupertrend(s, p, params[1])
		if name == "supertrend_dir" {
			return dir
		}
		return line
	case "cci":
		return chartCCI(s, p)
	case "dmi_pdi", "dmi_mdi", "dmi_adx":
		pdi, mdi, adx := chartDMI(s, p)
		switch name {
		case "dmi_pdi":
			return pdi
		case "dmi_mdi":
			return mdi
		default:
			return adx
		}
	case "bias":
		ma := fnSMA(s.Close, p)
		for i, c := range s.Close {
			if ma[i] > 0 {
				ma[i] = (c - ma[i]) / ma[i] * 100
			} else {
				ma[i] = math.NaN()
			}
		}
		return ma
	case "roc":
		out := nanSlice(s.Len())
		for i := p; i < s.Len(); i++ {
			if prev := s.Close[i-p]; prev > 0 {
				out[i] = (s.Close[i] - prev) / prev * 100
			}
		}
		return out
	case "vr":
		return chartVR(s, p)
	default:
		return nanSlice(s.Len())
	}
}

func chartTypicalPrice(s *Series, i int) float64 {
	return (seriesValue(s.High, i) + seriesValue(s.Low, i) + s.Close[i]) / 3
}

func chartVWAP(s *Series, period int) []float64 {
	out := nanSlice(s.Len())
	for i := range out {
		pv, vol := 0.0, 0.0
		missing := false
		for j := max(0, i-period+1); j <= i; j++ {
			v := seriesValue(s.Volume, j)
			tp := chartTypicalPrice(s, j)
			if !finite(v) || v < 0 || !finite(tp) {
				missing = true
				break
			}
			if v > 0 {
				pv += tp * v
				vol += v
			}
		}
		if !missing && vol > 0 {
			out[i] = pv / vol
		}
	}
	return out
}

func chartTrueRange(h, l, prevClose float64) float64 {
	return max(h-l, math.Abs(h-prevClose), math.Abs(l-prevClose))
}

func chartATR(s *Series, period int) []float64 {
	out := nanSlice(s.Len())
	run, sum := 0, 0.0
	p := float64(period)
	for i, c := range s.Close {
		prev := seriesValue(s.Close, i-1)
		if !finite(prev) {
			prev = seriesValue(s.Open, i)
		}
		tr := chartTrueRange(seriesValue(s.High, i), seriesValue(s.Low, i), prev)
		if !finite(tr) || !finite(c) {
			run, sum = 0, 0
			continue
		}
		run++
		switch {
		case run <= period:
			sum += tr
			if run == period {
				out[i] = sum / p
			}
		default:
			out[i] = (out[i-1]*(p-1) + tr) / p
		}
	}
	return out
}

func chartSupertrend(s *Series, period int, mult float64) (line, direction []float64) {
	atr := chartATR(s, period)
	line, direction = nanSlice(s.Len()), nanSlice(s.Len())
	upper, lower, dir := 0.0, 0.0, 1.0
	for i, a := range atr {
		if !finite(a) {
			continue
		}
		hl2 := (s.High[i] + s.Low[i]) / 2
		basicUpper, basicLower := hl2+mult*a, hl2-mult*a
		if i == 0 || !finite(atr[i-1]) {
			upper, lower, dir = basicUpper, basicLower, 1
			if s.Close[i] < hl2 {
				dir = -1
			}
		} else {
			prev := s.Close[i-1]
			if basicUpper < upper || prev > upper {
				upper = basicUpper
			}
			if basicLower > lower || prev < lower {
				lower = basicLower
			}
			if dir == 1 && s.Close[i] < lower {
				dir = -1
			} else if dir == -1 && s.Close[i] > upper {
				dir = 1
			}
		}
		line[i], direction[i] = lower, dir
		if dir == -1 {
			line[i] = upper
		}
	}
	return line, direction
}

func chartSAR(s *Series, step, maxStep float64) []float64 {
	out := nanSlice(s.Len())
	run := 0
	bull := false
	sar, ep, af := 0.0, 0.0, step
	for i, c := range s.Close {
		h, l := seriesValue(s.High, i), seriesValue(s.Low, i)
		if !finite(h) || !finite(l) || !finite(c) {
			run = 0
			continue
		}
		run++
		if run < 2 {
			continue
		}
		if run == 2 {
			bull = c >= s.Close[i-1]
			af = step
			sar, ep = s.High[i-1], l
			if bull {
				sar, ep = s.Low[i-1], h
			}
		} else {
			sar += af * (ep - sar)
			if bull {
				sar = min(sar, s.Low[i-1], s.Low[i-2])
				if l < sar {
					bull, sar, ep, af = false, max(ep, s.High[i-1], h), l, step
				} else if h > ep {
					ep, af = h, min(maxStep, af+step)
				}
			} else {
				sar = max(sar, s.High[i-1], s.High[i-2])
				if h > sar {
					bull, sar, ep, af = true, min(ep, s.Low[i-1], l), h, step
				} else if l < ep {
					ep, af = l, min(maxStep, af+step)
				}
			}
		}
		out[i] = sar
	}
	return out
}

func chartCCI(s *Series, period int) []float64 {
	tp := make([]float64, s.Len())
	for i := range tp {
		tp[i] = chartTypicalPrice(s, i)
	}
	ma := fnSMA(tp, period)
	for i := period - 1; i < len(tp); i++ {
		m := ma[i]
		if !finite(m) {
			continue
		}
		md := 0.0
		for _, v := range tp[i-period+1 : i+1] {
			md += math.Abs(v - m)
		}
		md /= float64(period)
		ma[i] = 0
		if md > 0 {
			ma[i] = (tp[i] - m) / (0.015 * md)
		}
	}
	return ma
}

func chartOBV(s *Series) []float64 {
	out := nanSlice(s.Len())
	total := 0.0
	valid := false
	for i, c := range s.Close {
		if !finite(c) {
			valid = false
			continue
		}
		if i == 0 {
			valid = true
			out[i] = total
			continue
		}
		prev := s.Close[i-1]
		v := seriesValue(s.Volume, i)
		if !valid || !finite(prev) || !finite(v) || v < 0 {
			valid = false
			continue
		}
		if c > prev {
			total += v
		} else if c < prev {
			total -= v
		}
		out[i] = total
	}
	return out
}

func chartDMI(s *Series, period int) (pdi, mdi, adx []float64) {
	pdi, mdi, adx = nanSlice(s.Len()), nanSlice(s.Len()), nanSlice(s.Len())
	p := float64(period)
	trSum, plusSum, minusSum, dxSum := 0.0, 0.0, 0.0, 0.0
	run := 0
	for i := 1; i < s.Len(); i++ {
		h, l := seriesValue(s.High, i), seriesValue(s.Low, i)
		tr := chartTrueRange(h, l, s.Close[i-1])
		upMove, dnMove := h-seriesValue(s.High, i-1), seriesValue(s.Low, i-1)-l
		if !finite(tr) || !finite(upMove) || !finite(dnMove) {
			trSum, plusSum, minusSum, dxSum, run = 0, 0, 0, 0, 0
			continue
		}
		pdm, mdm := 0.0, 0.0
		if upMove > dnMove && upMove > 0 {
			pdm = upMove
		} else if dnMove > upMove && dnMove > 0 {
			mdm = dnMove
		}
		run++
		if run <= period {
			trSum += tr
			plusSum += pdm
			minusSum += mdm
		} else {
			trSum = trSum - trSum/p + tr
			plusSum = plusSum - plusSum/p + pdm
			minusSum = minusSum - minusSum/p + mdm
		}
		if run < period {
			continue
		}
		plus, minus := 0.0, 0.0
		if trSum > 0 {
			plus, minus = plusSum/trSum*100, minusSum/trSum*100
		}
		pdi[i], mdi[i] = plus, minus
		dx := 0.0
		if denom := plus + minus; denom > 0 {
			dx = math.Abs(plus-minus) / denom * 100
		}
		if run <= 2*period-1 {
			dxSum += dx
			if run == 2*period-1 {
				adx[i] = dxSum / p
			}
		} else {
			adx[i] = (adx[i-1]*(p-1) + dx) / p
		}
	}
	return
}

func chartVR(s *Series, period int) []float64 {
	out := nanSlice(s.Len())
	for i := period; i < s.Len(); i++ {
		up, down, flat := 0.0, 0.0, 0.0
		for j := i - period + 1; j <= i; j++ {
			change := s.Close[j] - s.Close[j-1]
			if !finite(change) {
				down = math.NaN()
				break
			}
			v := seriesValue(s.Volume, j)
			if !finite(v) {
				continue
			}
			switch {
			case change > 0:
				up += v
			case change < 0:
				down += v
			default:
				flat += v
			}
		}
		if denom := down + flat*0.5; denom > 0 {
			out[i] = (up + flat*0.5) / denom * 100
		}
	}
	return out
}
