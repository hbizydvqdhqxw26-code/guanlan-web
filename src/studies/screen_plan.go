package screener

import "fmt"

// DailyInputs inspects the compiled tree. RequiredBars estimates warm-up,
// but recursive studies must start at the same prefix as the chart.
// Track event windows independently: MACD on one side of an AND does not
// turn a ten-bar count on the other side into decades of limit queries.
func (p *Program) DailyInputs(snapshot func(string) bool) (full, prices bool, events int, err error) {
	const prefix = 6000 // exceeds every daily chart prefix
	type slot struct {
		c  *CompiledCustomIndicator
		at int
	}
	visited := map[slot]int{}
	var visit func(node, int, *CompiledCustomIndicator)
	visit = func(n node, span int, custom *CompiledCustomIndicator) {
		if err != nil {
			return
		}
		switch v := n.(type) {
		case unaryNode:
			visit(v.expr, span, custom)
		case binaryNode:
			visit(v.left, span, custom)
			visit(v.right, span, custom)
		case localNode:
			k := slot{custom, v.index}
			if visited[k] >= span {
				return
			}
			visited[k] = span
			for _, step := range custom.steps {
				if step.slot == v.index {
					visit(step.expr, span, custom)
					return
				}
			}
		case identNode:
			if v.custom != nil {
				_, key, _ := splitCustomReference(v.name)
				visit(localNode{index: v.custom.outputByKey[key].slot}, span, v.custom)
				return
			}
			if snapshot(v.name) {
				if span > 1 {
					err = fmt.Errorf("%s 只有观察时点值，不能用于历史窗口", v.name)
				}
				return
			}
			if sourceRequiredBars[v.name] >= cumulativeHistoryBars {
				full = true
			}
			switch v.name {
			case "is_zt", "is_dt", "zt_count_10d", "zt_count_20d":
				events = max(events, span+max(1, derivedRequiredBars[v.name])-1)
			case "volume", "v", "amount", "vol_ratio_5d", "vol_ratio_20d":
			default:
				prices = true
			}
		case callNode:
			switch v.name {
			case "abs", "max", "min", "mod", "if":
			case "cross", "cross_up", "cross_down":
				span++
			case "ref", "lag":
				if k, ok := v.args[1].(numNode); ok {
					span += int(k.val)
				} else {
					span = prefix
					full = true
				}
			case "ma", "sma", "wma", "sum", "std", "every", "exist", "hhv", "llv", "count":
				if k := int(v.args[1].(numNode).val); k > 0 {
					span += k - 1
				} else {
					span = prefix
					full = true
				}
			case "boll_mid", "boll_up", "boll_dn":
				prices = true
			case "macd_dif", "macd_dea", "macd_hist", "kdj_k", "kdj_d", "kdj_j", "rsi":
				prices, full = true, true
			default:
				if spec, ok := chartStudies[v.name]; ok {
					full = full || spec.recursive
					prices = true
				} else {
					span = prefix
					full = true
				}
			}
			for _, a := range v.args {
				visit(a, span, custom)
			}
		}
	}
	visit(p.root, 1, nil)
	return
}

func DailyWindow(id string) int  { return derivedRequiredBars[id] }
func SourceField(id string) bool { return sourceRequiredBars[id] > 0 }
