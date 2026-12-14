package screener

import (
	"math"
	"slices"
)

type MACDParams [3]int

func (c callNode) macdArgs() (MACDParams, int) {
	k := MACDParams{12, 26, 9}
	for i, a := range c.args {
		k[i] = int(math.Round(a.(numNode).val))
	}
	switch c.name {
	case "macd_dea":
		return k, 1
	case "macd_hist":
		return k, 2
	}
	return k, 0
}

// Copy a completed state before stepping the provisional candle. Valid counts
// accepted closes, not updates. A gap after initialization is irreversible
// until the historical input is repaired and replayed.
type MACDState struct {
	Fast, Slow, DEA float64
	Valid           int
	Poisoned, Ready bool
}

func (m *MACDState) Step(k MACDParams, x float64) [3]float64 {
	missing := [3]float64{math.NaN(), math.NaN(), math.NaN()}
	if math.IsNaN(x) {
		m.Poisoned = m.Poisoned || m.Valid > 0
		return missing
	}
	if m.Poisoned {
		return missing
	}
	if m.Valid == 0 {
		m.Fast, m.Slow = x, x
	} else {
		m.Fast += 2.0 / float64(k[0]+1) * (x - m.Fast)
		m.Slow += 2.0 / float64(k[1]+1) * (x - m.Slow)
	}
	m.Valid++
	if m.Valid < k[1] {
		return missing
	}
	d := m.Fast - m.Slow
	if !m.Ready {
		m.DEA = d
		m.Ready = true
	} else {
		m.DEA += 2.0 / float64(k[2]+1) * (d - m.DEA)
	}
	return [3]float64{d, m.DEA, 2 * (d - m.DEA)}
}

func (s *Series) BindMACD(k MACDParams, dif, dea, hist []float64) {
	if s.macd == nil {
		s.macd = map[MACDParams]lineSet{}
	}
	s.macd[k] = lineSet{dif, dea, hist}
}

// Bound only the consumer of a fully initialized MACD. Unknown, cumulative
// and other recursive consumers always use the original full evaluator.
func (p *Program) MACDTail() (keys []MACDParams, bars int) {
	var need func(node) int
	need = func(n node) int {
		switch v := n.(type) {
		case numNode:
			return 1
		case identNode:
			if v.custom == nil && !SourceField(v.name) && v.name != "consec_up" {
				return max(1, DailyWindow(v.name))
			}
		case unaryNode:
			return need(v.expr)
		case binaryNode:
			return max(need(v.left), need(v.right))
		case callNode:
			switch v.name {
			case "macd_dif", "macd_dea", "macd_hist":
				k, _ := v.macdArgs()
				if !slices.Contains(keys, k) {
					keys = append(keys, k)
				}
				return 1
			case "ma", "sma", "wma", "sum", "std", "every", "exist", "hhv", "llv", "count":
				if k := int(v.args[1].(numNode).val); k > 0 {
					return k - 1 + need(v.args[0])
				}
			case "ref", "lag":
				if k, ok := v.args[1].(numNode); ok {
					return int(k.val) + need(v.args[0])
				}
			case "abs", "min", "max", "mod", "if", "cross", "cross_up", "cross_down":
				width := 1
				for _, arg := range v.args {
					width = max(width, need(arg))
				}
				if v.name == "cross" || v.name == "cross_up" || v.name == "cross_down" {
					width++
				}
				return width
			}
		}
		return 6000
	}
	bars = need(p.root)
	if bars > 512 {
		return nil, 0
	}
	return
}
