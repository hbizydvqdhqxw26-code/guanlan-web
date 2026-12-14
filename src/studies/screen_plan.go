package screener

import (
	"fmt"
	"maps"
	"slices"
)

// DailyInputs inspects the compiled tree. RequiredBars estimates warm-up,
// but recursive studies must start at the same prefix as the chart.
// Track event windows independently: MACD on one side of an AND does not
// turn a ten-bar count on the other side into decades of limit queries.
func (p *Program) DailyInputs(snapshot func(string) bool, columns ...func(string)) (full, prices bool, events int, err error) {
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
			for _, add := range columns {
				add(v.name)
			}
			// A 250-bar weighted volume window is finite even though it
			// shares the warm-up estimate used by several stateful studies.
			switch v.name {
			case "consec_up", "pvol_liang_wang":
				full = true
			default:
				if recursivePrice(v) {
					full = true
				}
			}
			switch v.name {
			case "is_zt", "is_dt", "zt_count_10d", "zt_count_20d":
				events = max(events, span+max(1, derivedRequiredBars[v.name])-1)
			case "volume", "v", "amount", "vol_ratio_5d", "vol_ratio_20d", "pvol_vol_ratio1", "pvol_vol_ratio10",
				"pvol_heap_wma5", "pvol_heap_wma5_up", "pvol_heap_ma5", "pvol_is_heap", "pvol_amo_new_high", "pvol_liang_wang":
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
				for _, add := range columns {
					add("close")
				}
			case "macd_dif", "macd_dea", "macd_hist", "kdj_k", "kdj_d", "kdj_j", "rsi":
				prices, full = true, true
				for _, add := range columns {
					add(v.name)
				}
			default:
				if spec, ok := chartStudies[v.name]; ok {
					for _, add := range columns {
						add(v.name + "()")
					}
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

// Chart function signatures share their real parameter defaults with validation.
func ChartExamples() map[string]string {
	out := map[string]string{}
	for name, study := range chartStudies {
		args := ""
		for i, v := range study.defaults {
			if i > 0 {
				args += ", "
			}
			args += fmt.Sprint(v)
		}
		out[name] = name + "(" + args + ")"
	}
	return out
}

func FormulaFields() []string { return slices.Sorted(maps.Keys(allowedIdents)) }

// A missing factor affects price-dependent kernels from that slot onwards.
// A raw event, volume comparison or earlier signal remains usable.
func recursivePrice(n node) bool {
	switch v := n.(type) {
	case identNode:
		switch v.name {
		case "td_yellow", "td_yellow_out", "td_orange", "td_bottom_confirm", "td_weak_rec", "boxz_frozen_upper",
			"pvol_vol_yin", "pvol_vol_yin_y", "fish_xys0", "fish_xys1", "fish_xys2", "fish_cys13",
			"fish_level", "fish_big_fish", "fish_gold":
			return true
		}
	case callNode:
		switch v.name {
		case "macd_dif", "macd_dea", "macd_hist", "kdj_k", "kdj_d", "kdj_j", "rsi":
			return true
		}
		return chartStudies[v.name].recursive
	}
	return false
}
