package screener

import (
	"fmt"
	"math"
	"slices"
	"strings"
)

var allowedIdents = func() map[string]bool {
	names := map[string]bool{
		// K 线序列字段
		"open": true, "high": true, "low": true, "close": true,
		"prev_close": true, "volume": true, "amount": true, "vwap": true, "pct": true,
		"o": true, "h": true, "l": true, "c": true, "v": true,
		"amplitude": true, "pct_5d": true, "pct_10d": true, "pct_20d": true, "pct_60d": true,
		"drawdown_20d": true, "drawdown_60d": true, "consec_up": true,
		"zt_count_10d": true, "zt_count_20d": true, "vol_ratio_5d": true, "vol_ratio_20d": true,
		"bias_20": true, "atr14_pct": true,
		"pe_ttm": true, "pe_static": true, "pb": true, "roe": true,
		"revenue_yoy": true, "profit_yoy": true, "gross_margin": true,
		"lhb_net_buy": true, "in_lhb": true, "seal_amount_ratio": true, "seal_mv_ratio": true,
		"sina_net_amount": true, "sina_net_pct": true, "chip_profit_ratio": true,
		// 当日快照与四池标量（仅在最后一根有效）
		"turnover": true, "volume_ratio": true, "speed": true,
		"float_mv": true, "total_mv": true, "main_net": true, "main_net_pct": true,
		"board_count": true, "prev_board": true, "seal_breaks": true, "seal_fund": true,
		"in_zt": true, "is_zt": true, "in_zb": true, "in_yzt": true, "in_dt": true, "is_dt": true, "is_st": true,
		// Batch 2 (M4) 扩展标量（两融/北向/事件排雷/热度/估值分位/股息率）
		"margin_balance": true, "margin_net_buy": true, "northbound_ratio": true,
		"forecast_profit_yoy": true, "unlock_days": true, "reduce_plan": true, "buyback_active": true,
		"pledge_ratio": true, "inst_survey_30d": true, "hot_rank": true,
		"pe_percentile_3y": true, "pb_percentile_3y": true, "dividend_yield": true,
	}
	for name := range derivedRequiredBars {
		names[name] = true
	}
	for name := range snapshotOnlyIdents {
		names[name] = true
	}
	return names
}()

var snapshotOnlyIdents = map[string]bool{
	"price": true, "pre_close": true, "change_pct": true, "change_amount": true, "open_pct": true,
	"total_shares": true, "float_shares": true, "peak_pct": true, "from_high_pct": true, "vwap_bias_pct": true,
	"limit_up": true, "limit_down": true, "limit_up_dist_pct": true, "volume_ratio_rt": true, "suspended": true,
	"delta_pct": true, "delta_amount": true, "relative": true, "delta_relative": true,
	"first_seal": true, "last_seal": true, "promoted": true, "touched": true, "opened": true,
	"pe_ttm": true, "pe_static": true, "pb": true, "roe": true,
	"revenue_yoy": true, "profit_yoy": true, "gross_margin": true,
	"lhb_net_buy": true, "in_lhb": true, "seal_amount_ratio": true, "seal_mv_ratio": true,
	"sina_net_amount": true, "sina_net_pct": true, "chip_profit_ratio": true,
	"turnover": true, "volume_ratio": true, "speed": true,
	"float_mv": true, "total_mv": true, "main_net": true, "main_net_pct": true,
	"board_count": true, "prev_board": true, "seal_breaks": true, "seal_fund": true,
	"in_zb": true, "in_yzt": true,
	"margin_balance": true, "margin_net_buy": true, "northbound_ratio": true,
	"forecast_profit_yoy": true, "unlock_days": true, "reduce_plan": true, "buyback_active": true,
	"pledge_ratio": true, "inst_survey_30d": true, "hot_rank": true,
	"pe_percentile_3y": true, "pb_percentile_3y": true, "dividend_yield": true,
}

var shareCapitalIdents = map[string]bool{"turnover": true, "float_mv": true, "total_mv": true}

var derivedRequiredBars = func() map[string]int {
	bars := map[string]int{
		"pct_120d": 121, "pct_250d": 251, "pos_60d": 60,
		"amplitude": 1, "pct_5d": 6, "pct_10d": 11, "pct_20d": 21, "pct_60d": 61,
		"drawdown_20d": 20, "drawdown_60d": 60, "consec_up": 30,
		"zt_count_10d": 10, "zt_count_20d": 20, "vol_ratio_5d": 5, "vol_ratio_20d": 20,
		"bias_20": 20, "atr14_pct": 15,
	}
	for name, n := range sourceRequiredBars {
		bars[name] = n
	}
	return bars
}()

// 递推和累计指标从已加载数据的首个有效值开始；扫描默认请求一年的历史。
const cumulativeHistoryBars = 250

var sourceRequiredBars = map[string]int{
	"td_yellow": cumulativeHistoryBars, "td_yellow_out": cumulativeHistoryBars,
	"td_orange": cumulativeHistoryBars, "td_bottom_confirm": cumulativeHistoryBars, "td_weak_rec": cumulativeHistoryBars,
	"boxz_upper": 16, "boxz_lower": 16, "boxz_width_pct": 16, "boxz_flat": 16,
	"boxz_tight": 21, "boxz_breakout": 16, "boxz_resonance": 21, "boxz_frozen_upper": cumulativeHistoryBars,
	"pvol_vol_ratio1": 2, "pvol_vol_ratio10": 11, "pvol_v2_up": 2, "pvol_v2_dn": 2,
	"pvol_v5_up": 2, "pvol_v5_dn": 2, "pvol_shrink": 2, "pvol_fake_yin": 2,
	"pvol_vol_yin": cumulativeHistoryBars, "pvol_vol_yin_y": cumulativeHistoryBars,
	"pvol_heap_wma5": 250, "pvol_heap_wma5_up": 251, "pvol_is_heap": 250, "pvol_heap_ma5": 250,
	"pvol_amo_new_high": 201, "pvol_liang_wang": cumulativeHistoryBars,
	"fish_xys0": cumulativeHistoryBars, "fish_xys1": cumulativeHistoryBars, "fish_xys2": cumulativeHistoryBars,
	"fish_cys13": cumulativeHistoryBars, "fish_xyshsl": 52,
	"fish_level": cumulativeHistoryBars, "fish_big_fish": cumulativeHistoryBars, "fish_gold": cumulativeHistoryBars,
}

// UsesShareCapital reports expressions that need historical capital, including derived snapshot fields.
func (p *Program) UsesShareCapital() bool {
	return p != nil && p.usesIdent(func(name string) bool {
		switch name {
		case "chip_profit_ratio", "fish_xyshsl", "fish_level", "fish_big_fish":
			return true
		default:
			return shareCapitalIdents[name]
		}
	})
}

// UsesPureSnapshot excludes capital fields from the legacy snapshot category.
func (p *Program) UsesPureSnapshot() bool {
	return p != nil && p.usesIdent(func(name string) bool {
		return snapshotOnlyIdents[name] && !shareCapitalIdents[name]
	})
}

func (p *Program) usesIdent(matches func(string) bool) bool {
	for _, name := range p.customFields {
		if matches(name) {
			return true
		}
	}
	return nodeUsesIdent(p.root, matches)
}

func nodeUsesIdent(n node, matches func(string) bool) bool {
	switch x := n.(type) {
	case identNode:
		return matches(x.name)
	case unaryNode:
		return nodeUsesIdent(x.expr, matches)
	case binaryNode:
		return nodeUsesIdent(x.left, matches) || nodeUsesIdent(x.right, matches)
	case callNode:
		for _, a := range x.args {
			if nodeUsesIdent(a, matches) {
				return true
			}
		}
		return false
	default:
		return false
	}
}

func constInt(n node, fn string, minV, maxV int) (int, error) {
	num, ok := n.(numNode)
	if !ok {
		return 0, fmt.Errorf("函数 %s 的周期参数必须是整数常量", fn)
	}
	v := int(math.Round(num.val))
	if math.Abs(num.val-float64(v)) > 1e-9 || v < minV || v > maxV {
		return 0, fmt.Errorf("函数 %s 的周期参数需在 [%d, %d] 之间", fn, minV, maxV)
	}
	return v, nil
}

func constFloat(n node, fn string) (float64, error) {
	num, ok := n.(numNode)
	if !ok {
		return 0, fmt.Errorf("函数 %s 的参数必须是数字常量", fn)
	}
	return num.val, nil
}

type exprValidator func(name string) (int, error)

func (v exprValidator) validateNode(n node) (int, error) {
	switch x := n.(type) {
	case numNode:
		return 1, nil
	case localNode:
		return x.bars, nil
	case identNode:
		if strings.HasPrefix(x.name, "custom.") {
			return v(x.name)
		}
		if x.name == tdxMissingIdent {
			return 1, nil
		}
		if !allowedIdents[x.name] {
			if field, ok := FieldByID(x.name); ok {
				return 0, fmt.Errorf("时序公式不支持目录字段 %q；请用 spec.rules[].field = %q，或使用对应时序变量（如 close、open、volume）", x.name, field.ID)
			}
			return 0, fmt.Errorf("未知字段 %q", x.name)
		}
		if bars := derivedRequiredBars[x.name]; bars > 0 {
			return bars, nil
		}
		return 1, nil
	case unaryNode:
		return v.validateNode(x.expr)
	case binaryNode:
		l, err := v.validateNode(x.left)
		if err != nil {
			return 0, err
		}
		r, err := v.validateNode(x.right)
		if err != nil {
			return 0, err
		}
		return maxInt(l, r), nil
	case callNode:
		return v.validateCall(x)
	default:
		return 0, fmt.Errorf("不支持的表达式节点")
	}
}

func (v exprValidator) validateCall(c callNode) (int, error) {
	switch c.name {
	case "ref", "lag":
		if len(c.args) != 2 {
			return 0, fmt.Errorf("%s 需要 2 个参数: %s(序列, 偏移天数)", c.name, c.name)
		}
		sub, err := v.validateNode(c.args[0])
		if err != nil {
			return 0, err
		}
		if _, isConst := c.args[1].(numNode); isConst {
			k, err := constInt(c.args[1], c.name, 0, 500)
			if err != nil {
				return 0, err
			}
			return sub + k, nil
		}
		// 支持动态偏移（如 ref(low, barslast(cond) + 1)）
		dyn, err := v.validateNode(c.args[1])
		if err != nil {
			return 0, err
		}
		return maxInt(maxInt(sub, dyn)+1, 60), nil
	case "valuewhen":
		if len(c.args) != 2 {
			return 0, fmt.Errorf("valuewhen 需要 2 个参数: valuewhen(条件, 取值序列)")
		}
		a, err := v.validateNode(c.args[0])
		if err != nil {
			return 0, err
		}
		b, err := v.validateNode(c.args[1])
		if err != nil {
			return 0, err
		}
		return maxInt(maxInt(a, b)+1, 60), nil
	case "sma", "ma", "ema", "wma", "hhv", "llv", "sum", "std", "count", "every", "exist":
		if len(c.args) != 2 {
			return 0, fmt.Errorf("%s 需要 2 个参数: %s(序列, 周期)", c.name, c.name)
		}
		sub, err := v.validateNode(c.args[0])
		if err != nil {
			return 0, err
		}
		minimum := 1
		if c.name == "count" || c.name == "hhv" || c.name == "llv" {
			minimum = 0
		}
		k, err := constInt(c.args[1], c.name, minimum, 500)
		if err != nil {
			return 0, err
		}
		if c.name == "ema" {
			return sub + k*3, nil
		}
		if k == 0 {
			return sub + cumulativeHistoryBars - 1, nil
		}
		return sub + k - 1, nil
	case "dma":
		if len(c.args) != 2 {
			return 0, fmt.Errorf("dma 需要 2 个参数: dma(序列, 权重)")
		}
		x, err := v.validateNode(c.args[0])
		if err != nil {
			return 0, err
		}
		w, err := v.validateNode(c.args[1])
		if err != nil {
			return 0, err
		}
		return maxInt(x, w) + cumulativeHistoryBars - 1, nil
	case "toprange", "barscount":
		if len(c.args) != 1 {
			return 0, fmt.Errorf("%s 需要 1 个序列参数", c.name)
		}
		sub, err := v.validateNode(c.args[0])
		return sub + cumulativeHistoryBars - 1, err
	case "barslast":
		if len(c.args) != 1 {
			return 0, fmt.Errorf("barslast 需要 1 个参数: barslast(条件)")
		}
		sub, err := v.validateNode(c.args[0])
		if err != nil {
			return 0, err
		}
		return maxInt(sub+1, 60), nil
	case "cross_up", "cross", "cross_down":
		if len(c.args) != 2 {
			return 0, fmt.Errorf("%s 需要 2 个参数: %s(序列A, 序列B)", c.name, c.name)
		}
		l, err := v.validateNode(c.args[0])
		if err != nil {
			return 0, err
		}
		r, err := v.validateNode(c.args[1])
		if err != nil {
			return 0, err
		}
		return maxInt(l, r) + 1, nil
	case "abs":
		if len(c.args) != 1 {
			return 0, fmt.Errorf("abs 需要 1 个参数")
		}
		return v.validateNode(c.args[0])
	case "max", "min", "mod":
		if len(c.args) != 2 {
			return 0, fmt.Errorf("%s 需要 2 个参数", c.name)
		}
		l, err := v.validateNode(c.args[0])
		if err != nil {
			return 0, err
		}
		r, err := v.validateNode(c.args[1])
		if err != nil {
			return 0, err
		}
		return maxInt(l, r), nil
	case "if":
		if len(c.args) != 3 {
			return 0, fmt.Errorf("if 需要 3 个参数: if(条件, 真值, 假值)")
		}
		a, err := v.validateNode(c.args[0])
		if err != nil {
			return 0, err
		}
		b, err := v.validateNode(c.args[1])
		if err != nil {
			return 0, err
		}
		d, err := v.validateNode(c.args[2])
		if err != nil {
			return 0, err
		}
		return maxInt(a, maxInt(b, d)), nil
	case "macd_dif":
		if len(c.args) != 0 && len(c.args) != 2 {
			return 0, fmt.Errorf("macd_dif 需要 0 或 2 个参数: macd_dif([fast, slow])")
		}
		slow := 26
		if len(c.args) == 2 {
			if _, err := constInt(c.args[0], c.name, 1, 200); err != nil {
				return 0, err
			}
			var err error
			slow, err = constInt(c.args[1], c.name, 2, 300)
			if err != nil {
				return 0, err
			}
		}
		return slow * 3, nil
	case "macd_dea", "macd_hist":
		if len(c.args) != 0 && len(c.args) != 3 {
			return 0, fmt.Errorf("%s 需要 0 或 3 个参数: %s([fast, slow, signal])", c.name, c.name)
		}
		slow, sig := 26, 9
		if len(c.args) == 3 {
			if _, err := constInt(c.args[0], c.name, 1, 200); err != nil {
				return 0, err
			}
			var err error
			if slow, err = constInt(c.args[1], c.name, 2, 300); err != nil {
				return 0, err
			}
			if sig, err = constInt(c.args[2], c.name, 1, 100); err != nil {
				return 0, err
			}
		}
		return slow*3 + sig, nil
	case "kdj_k", "kdj_d", "kdj_j":
		if len(c.args) != 0 && len(c.args) != 3 {
			return 0, fmt.Errorf("%s 需要 0 或 3 个参数: %s([n, m1, m2])", c.name, c.name)
		}
		kn, m1, m2 := 9, 3, 3
		if len(c.args) == 3 {
			var err error
			if kn, err = constInt(c.args[0], c.name, 2, 200); err != nil {
				return 0, err
			}
			if m1, err = constInt(c.args[1], c.name, 1, 100); err != nil {
				return 0, err
			}
			if m2, err = constInt(c.args[2], c.name, 1, 100); err != nil {
				return 0, err
			}
		}
		return kn + maxInt(m1, m2)*15, nil
	case "boll_mid":
		if len(c.args) != 0 && len(c.args) != 1 {
			return 0, fmt.Errorf("boll_mid 需要 0 或 1 个参数: boll_mid([n])")
		}
		bn := 20
		if len(c.args) == 1 {
			var err error
			if bn, err = constInt(c.args[0], c.name, 2, 300); err != nil {
				return 0, err
			}
		}
		return bn, nil
	case "boll_up", "boll_dn":
		if len(c.args) != 0 && len(c.args) != 2 {
			return 0, fmt.Errorf("%s 需要 0 或 2 个参数: %s([n, k])", c.name, c.name)
		}
		bn := 20
		if len(c.args) == 2 {
			var err error
			if bn, err = constInt(c.args[0], c.name, 2, 300); err != nil {
				return 0, err
			}
			if _, err = constFloat(c.args[1], c.name); err != nil {
				return 0, err
			}
		}
		return bn, nil
	case "rsi":
		if len(c.args) != 0 && len(c.args) != 1 {
			return 0, fmt.Errorf("rsi 需要 0 或 1 个参数: rsi([n])")
		}
		rn := 14
		if len(c.args) == 1 {
			var err error
			if rn, err = constInt(c.args[0], c.name, 2, 200); err != nil {
				return 0, err
			}
		}
		return rn * 6, nil
	default:
		if study, ok := chartStudies[c.name]; ok {
			return study.requiredBars(c)
		}
		return 0, fmt.Errorf("不支持的函数 %q", c.name)
	}
}

// --- Evaluation ---

func nanSlice(n int) []float64 {
	out := make([]float64, n)
	for i := range out {
		out[i] = math.NaN()
	}
	return out
}

func alignedValues(values []float64, n int) []float64 {
	if len(values) == n {
		return values
	}
	out := nanSlice(n)
	copy(out, values)
	return out
}

func evalNode(n node, s *Series) []float64 {
	values := evalNodeRaw(n, s)
	if s.customLocals != nil {
		// Treat overflow and infinite inputs as missing before downstream
		// comparisons or rolling functions can turn them into finite values.
		return maskInfiniteValues(values)
	}
	return values
}

func maskInfiniteValues(values []float64) []float64 {
	for i, value := range values {
		if math.IsInf(value, 0) {
			masked := append([]float64(nil), values...)
			for j := i; j < len(masked); j++ {
				if math.IsInf(masked[j], 0) {
					masked[j] = math.NaN()
				}
			}
			return masked
		}
	}
	return values
}

func evalNodeRaw(n node, s *Series) []float64 {
	total := s.Len()
	switch x := n.(type) {
	case numNode:
		out := make([]float64, total)
		for i := range out {
			out[i] = x.val
		}
		return out
	case localNode:
		return s.customLocals[x.index]
	case identNode:
		if x.custom != nil {
			return s.evalCustomReference(x.name, x.custom)
		}
		return evalIdent(x.name, s)
	case unaryNode:
		v := evalNode(x.expr, s)
		out := make([]float64, total)
		for i := 0; i < total; i++ {
			if math.IsNaN(v[i]) {
				out[i] = math.NaN()
				continue
			}
			switch x.op {
			case tokMinus:
				out[i] = -v[i]
			case tokPlus:
				out[i] = v[i]
			case tokNot:
				if v[i] == 0 {
					out[i] = 1
				} else {
					out[i] = 0
				}
			}
		}
		return out
	case binaryNode:
		l := evalNode(x.left, s)
		r := evalNode(x.right, s)
		out := evalBinary(x.op, l, r)
		return out
	case callNode:
		return evalCall(x, s)
	default:
		return nanSlice(total)
	}
}

func evalIdent(name string, s *Series) []float64 {
	n := s.Len()
	if strings.HasPrefix(name, "custom.") {
		return s.evalCustomReference(name, nil)
	}
	if name == tdxMissingIdent {
		return nanSlice(n)
	}
	// A table may supply formal pool membership independently of price hits.
	if value, ok := s.Scalars[name]; ok && (name == "in_zt" || name == "in_dt" || name == "is_st") {
		out := nanSlice(n)
		if n > 0 {
			out[n-1] = value
		}
		return out
	}
	if sourceRequiredBars[name] > 0 {
		base, start := s.historySpan()
		return base.sourceLine(name)[start : start+n]
	}
	if derivedRequiredBars[name] > 0 {
		out := nanSlice(n)
		for i := range out {
			d := computeDailyMetrics(s, i)
			var value *float64
			var count *int
			switch name {
			case "amplitude":
				value = d.Amplitude
			case "pct_120d":
				value = d.Pct120D
			case "pct_250d":
				value = d.Pct250D
			case "pos_60d":
				value = d.Pos60D
			case "pct_5d":
				value = d.Pct5D
			case "pct_10d":
				value = d.Pct10D
			case "pct_20d":
				value = d.Pct20D
			case "pct_60d":
				value = d.Pct60D
			case "drawdown_20d":
				value = d.Drawdown20D
			case "drawdown_60d":
				value = d.Drawdown60D
			case "consec_up":
				count = d.ConsecUp
			case "zt_count_10d":
				count = d.ZTCount10D
			case "zt_count_20d":
				count = d.ZTCount20D
			case "vol_ratio_5d":
				value = d.VolRatio5D
			case "vol_ratio_20d":
				value = d.VolRatio20D
			case "bias_20":
				value = d.Bias20
			case "atr14_pct":
				value = d.ATR14Pct
			}
			if value != nil {
				out[i] = *value
			}
			if count != nil {
				out[i] = float64(*count)
			}
		}
		return out
	}
	if shareCapitalIdents[name] {
		values := s.Turnover
		if name == "float_mv" {
			values = s.FloatMV
		}
		if name == "total_mv" {
			values = s.TotalMV
		}
		out := nanSlice(n)
		if len(values) == n {
			copy(out, values)
		}
		if n > 0 && math.IsNaN(out[n-1]) {
			if value, ok := s.Scalars[name]; ok && finite(value) {
				out[n-1] = value
			}
		}
		return out
	}
	switch name {
	case "open", "o":
		return alignedValues(s.Open, n)
	case "high", "h":
		return alignedValues(s.High, n)
	case "low", "l":
		return alignedValues(s.Low, n)
	case "close", "c":
		return s.Close
	case "volume", "v":
		return alignedValues(s.Volume, n)
	case "amount":
		return alignedValues(s.Amount, n)
	case "vwap":
		out := nanSlice(n)
		for i := range out {
			if value, ok := s.DailyVWAPAt(i); ok {
				out[i] = value
			}
		}
		return out
	case "prev_close":
		if len(s.PrevClose) == n {
			return s.PrevClose
		}
		return nanSlice(n)
	case "pct":
		out := nanSlice(n)
		for i := range out {
			out[i] = Pct(s.Close[i], seriesValue(s.PrevClose, i))
		}
		return out
	case "in_zt", "is_zt":
		if len(s.IsZT) == n {
			return s.IsZT
		}
		out := nanSlice(n)
		if n > 0 && s.Scalars != nil {
			if val, ok := s.Scalars["in_zt"]; ok {
				out[n-1] = val
			}
		}
		return out
	case "in_dt", "is_dt":
		if len(s.IsDT) == n {
			return s.IsDT
		}
		out := nanSlice(n)
		if n > 0 && s.Scalars != nil {
			if val, ok := s.Scalars["in_dt"]; ok {
				out[n-1] = val
			}
		}
		return out
	case "is_st":
		out := nanSlice(n)
		if len(s.IsST) == n {
			for i := 0; i < n; i++ {
				if !math.IsNaN(s.Close[i]) {
					out[i] = boolNum(s.IsST[i])
				}
			}
		}
		return out
	default:
		out := nanSlice(n)
		if n > 0 && s.Scalars != nil {
			if val, ok := s.Scalars[name]; ok {
				out[n-1] = val
			}
		}
		return out
	}
}

func evalBinary(op tokKind, l, r []float64) []float64 {
	n := len(l)
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		a, b := l[i], r[i]
		// 三值逻辑（Kleene）：and 遇已知假直接判假，or 遇已知真直接判真，不因另一侧缺数而丢失确定结论
		switch op {
		case tokAnd:
			if (!math.IsNaN(a) && a == 0) || (!math.IsNaN(b) && b == 0) {
				out[i] = 0
			} else if !math.IsNaN(a) && !math.IsNaN(b) {
				out[i] = 1
			} else {
				out[i] = math.NaN()
			}
			continue
		case tokOr:
			if (!math.IsNaN(a) && a != 0) || (!math.IsNaN(b) && b != 0) {
				out[i] = 1
			} else if !math.IsNaN(a) && !math.IsNaN(b) {
				out[i] = 0
			} else {
				out[i] = math.NaN()
			}
			continue
		}
		if math.IsNaN(a) || math.IsNaN(b) {
			out[i] = math.NaN()
			continue
		}
		switch op {
		case tokPlus:
			out[i] = a + b
		case tokMinus:
			out[i] = a - b
		case tokStar:
			out[i] = a * b
		case tokSlash:
			if b == 0 {
				out[i] = math.NaN()
			} else {
				out[i] = a / b
			}
		case tokGT:
			out[i] = boolNum(a > b)
		case tokGE:
			out[i] = boolNum(a >= b)
		case tokLT:
			out[i] = boolNum(a < b)
		case tokLE:
			out[i] = boolNum(a <= b)
		case tokEQ:
			out[i] = boolNum(math.Abs(a-b) <= 1e-9)
		case tokNE:
			out[i] = boolNum(math.Abs(a-b) > 1e-9)
		}
	}
	return out
}

func boolNum(v bool) float64 {
	if v {
		return 1
	}
	return 0
}

func evalCall(c callNode, s *Series) []float64 {
	n := s.Len()
	switch c.name {
	case "ref", "lag":
		x := evalNode(c.args[0], s)
		if num, isConst := c.args[1].(numNode); isConst {
			k := int(math.Round(num.val))
			if k == 0 {
				return x
			}
			out := nanSlice(n)
			for i := k; i < n; i++ {
				out[i] = x[i-k]
			}
			return out
		}
		off := evalNode(c.args[1], s)
		out := nanSlice(n)
		for i := 0; i < n; i++ {
			if math.IsNaN(off[i]) {
				continue
			}
			k := int(math.Round(off[i]))
			if k >= 0 && i-k >= 0 {
				out[i] = x[i-k]
			}
		}
		return out
	case "valuewhen":
		cond := evalNode(c.args[0], s)
		expr := evalNode(c.args[1], s)
		out := nanSlice(n)
		seenValid := false
		hasVal := false
		lastVal := math.NaN()
		for i := 0; i < n; i++ {
			if math.IsNaN(cond[i]) {
				if seenValid {
					// 序列中段缺数时，不能延续缺口前的结构值
					hasVal = false
				}
				continue
			}
			seenValid = true
			if cond[i] != 0 {
				lastVal = expr[i]
				hasVal = !math.IsNaN(lastVal)
			}
			if hasVal {
				out[i] = lastVal
			}
		}
		return out
	case "sma", "ma":
		x := evalNode(c.args[0], s)
		k := int(math.Round(c.args[1].(numNode).val))
		return s.onTradingBars(x, func(x []float64) []float64 {
			return sharedLine("ma", [3]int{k}, 0, func() lineSet { return lineSet{fnSMA(x, k)} }, x)
		})
	case "wma":
		return fnWMA(evalNode(c.args[0], s), int(math.Round(c.args[1].(numNode).val)))
	case "dma", "toprange", "barscount":
		base, start := s.historySpan()
		x := evalNode(c.args[0], base)
		var out []float64
		switch c.name {
		case "dma":
			out = fnDMA(x, evalNode(c.args[1], base))
		case "toprange":
			out = fnToprange(x)
		case "barscount":
			out = fnBarscount(x)
		}
		return out[start : start+n]
	case "ema":
		x := evalNode(c.args[0], s)
		k := int(math.Round(c.args[1].(numNode).val))
		return s.onTradingBars(x, func(x []float64) []float64 { return fnEMA(x, k) })
	case "hhv", "llv", "count":
		k := int(math.Round(c.args[1].(numNode).val))
		base, start := s, 0
		if k == 0 {
			base, start = s.historySpan()
		}
		x := evalNode(c.args[0], base)
		if c.name == "count" {
			return fnCount(x, k)[start : start+n]
		}
		return base.onTradingBars(x, func(x []float64) []float64 {
			return fnExtremum(x, k, c.name == "hhv")
		})[start : start+n]
	case "sum":
		x := evalNode(c.args[0], s)
		k := int(math.Round(c.args[1].(numNode).val))
		return fnSum(x, k)
	case "std":
		x := evalNode(c.args[0], s)
		k := int(math.Round(c.args[1].(numNode).val))
		return s.onTradingBars(x, func(x []float64) []float64 { return fnStd(x, k) })
	case "every":
		x := evalNode(c.args[0], s)
		k := int(math.Round(c.args[1].(numNode).val))
		return fnEvery(x, k)
	case "exist":
		x := evalNode(c.args[0], s)
		k := int(math.Round(c.args[1].(numNode).val))
		return fnExist(x, k)
	case "barslast":
		x := evalNode(c.args[0], s)
		out := nanSlice(n)
		seenValid := false
		last := -1
		for i := 0; i < n; i++ {
			if math.IsNaN(x[i]) {
				if seenValid {
					last = -1
				}
				continue
			}
			seenValid = true
			if x[i] != 0 {
				last = i
			}
			if last >= 0 {
				out[i] = float64(i - last)
			}
		}
		return out
	case "cross_up", "cross", "cross_down":
		return crossing(evalNode(c.args[0], s), evalNode(c.args[1], s), c.name == "cross_down")
	case "abs":
		x := evalNode(c.args[0], s)
		out := make([]float64, n)
		for i := 0; i < n; i++ {
			out[i] = math.Abs(x[i])
		}
		return out
	case "max", "min", "mod":
		a := evalNode(c.args[0], s)
		b := evalNode(c.args[1], s)
		out := nanSlice(n)
		for i := 0; i < n; i++ {
			if math.IsNaN(a[i]) || math.IsNaN(b[i]) {
				continue
			}
			switch c.name {
			case "max":
				out[i] = math.Max(a[i], b[i])
			case "min":
				out[i] = math.Min(a[i], b[i])
			case "mod":
				out[i] = math.Mod(a[i], b[i])
			}
		}
		return out
	case "if":
		cond := evalNode(c.args[0], s)
		a := evalNode(c.args[1], s)
		b := evalNode(c.args[2], s)
		out := nanSlice(n)
		for i := 0; i < n; i++ {
			if math.IsNaN(cond[i]) {
				continue
			}
			if cond[i] != 0 {
				out[i] = a[i]
			} else {
				out[i] = b[i]
			}
		}
		return out
	case "macd_dif":
		fast, slow := 12, 26
		if len(c.args) == 2 {
			fast = int(math.Round(c.args[0].(numNode).val))
			slow = int(math.Round(c.args[1].(numNode).val))
		}
		return s.macdLine(fast, slow, 9, 0)
	case "macd_dea":
		fast, slow, sig := 12, 26, 9
		if len(c.args) == 3 {
			fast = int(math.Round(c.args[0].(numNode).val))
			slow = int(math.Round(c.args[1].(numNode).val))
			sig = int(math.Round(c.args[2].(numNode).val))
		}
		return s.macdLine(fast, slow, sig, 1)
	case "macd_hist":
		fast, slow, sig := 12, 26, 9
		if len(c.args) == 3 {
			fast = int(math.Round(c.args[0].(numNode).val))
			slow = int(math.Round(c.args[1].(numNode).val))
			sig = int(math.Round(c.args[2].(numNode).val))
		}
		return s.macdLine(fast, slow, sig, 2)
	case "kdj_k", "kdj_d", "kdj_j":
		kn, m1, m2 := 9, 3, 3
		if len(c.args) == 3 {
			kn = int(math.Round(c.args[0].(numNode).val))
			m1 = int(math.Round(c.args[1].(numNode).val))
			m2 = int(math.Round(c.args[2].(numNode).val))
		}
		return s.onTradingHLC(func(h, l, cl []float64) []float64 {
			idx := 0
			if c.name == "kdj_d" {
				idx = 1
			} else if c.name == "kdj_j" {
				idx = 2
			}
			return sharedLine("kdj", [3]int{kn, m1, m2}, idx, func() lineSet {
				k, d, j := calcKDJ(h, l, cl, kn, m1, m2)
				return lineSet{k, d, j}
			}, h, l, cl)
		})
	case "boll_mid":
		bn := 20
		if len(c.args) == 1 {
			bn = int(math.Round(c.args[0].(numNode).val))
		}
		return s.onTradingBars(s.Close, func(x []float64) []float64 { return fnSMA(x, bn) })
	case "boll_up", "boll_dn":
		bn, bk := 20, 2.0
		if len(c.args) == 2 {
			bn = int(math.Round(c.args[0].(numNode).val))
			bk = c.args[1].(numNode).val
		}
		mid := s.onTradingBars(s.Close, func(x []float64) []float64 { return fnSMA(x, bn) })
		sd := s.onTradingBars(s.Close, func(x []float64) []float64 { return fnStd(x, bn) })
		out := nanSlice(n)
		for i := 0; i < n; i++ {
			if math.IsNaN(mid[i]) || math.IsNaN(sd[i]) {
				continue
			}
			if c.name == "boll_up" {
				out[i] = mid[i] + bk*sd[i]
			} else {
				out[i] = mid[i] - bk*sd[i]
			}
		}
		return out
	case "rsi":
		rn := 14
		if len(c.args) == 1 {
			rn = int(math.Round(c.args[0].(numNode).val))
		}
		return calcRSI(s.Close, rn)
	default:
		if study, ok := chartStudies[c.name]; ok {
			return study.eval(c, s)
		}
		return nanSlice(n)
	}
}

// onTradingBars preserves alignment in the returned series while giving
// technical functions the same observations a traded-bar chart would use.
// An unresolved market gap occupies a slot and invalidates its rolling window.
func (s *Series) onTradingBars(values []float64, compute func([]float64) []float64) []float64 {
	if !slices.Contains(s.Suspended, true) && !slices.Contains(s.MarketGap, true) {
		return compute(values)
	}
	bars := make([]float64, 0, len(values))
	for i, value := range values {
		if s.suspendedAt(i) {
			continue
		}
		if s.marketGapAt(i) {
			value = math.NaN()
		}
		bars = append(bars, value)
	}
	computed, out := compute(bars), nanSlice(len(values))
	j := 0
	for i := range out {
		if s.suspendedAt(i) {
			continue
		}
		if !s.marketGapAt(i) {
			out[i] = computed[j]
		}
		j++
	}
	return out
}

// onTradingHLC mirrors onTradingBars for multi-series indicators (such as KDJ)
// so suspended bars do not poison recursive state while market gaps still do.
func (s *Series) onTradingHLC(compute func(highs, lows, closes []float64) []float64) []float64 {
	if !slices.Contains(s.Suspended, true) && !slices.Contains(s.MarketGap, true) {
		return compute(s.High, s.Low, s.Close)
	}
	n := len(s.Close)
	highs := make([]float64, 0, n)
	lows := make([]float64, 0, n)
	closes := make([]float64, 0, n)
	for i := 0; i < n; i++ {
		if s.suspendedAt(i) {
			continue
		}
		h, l, c := s.High[i], s.Low[i], s.Close[i]
		if s.marketGapAt(i) {
			h, l, c = math.NaN(), math.NaN(), math.NaN()
		}
		highs = append(highs, h)
		lows = append(lows, l)
		closes = append(closes, c)
	}
	computed, out := compute(highs, lows, closes), nanSlice(n)
	j := 0
	for i := range out {
		if s.suspendedAt(i) {
			continue
		}
		if !s.marketGapAt(i) {
			out[i] = computed[j]
		}
		j++
	}
	return out
}

// Use the source studies' left-to-right summation order. Subtracting a
// departing value from a long-lived accumulator drifts at equality/crossings.
func fnSMA(x []float64, k int) []float64 {
	out := sourceSum(x, k)
	for i := range out {
		out[i] /= float64(k)
	}
	return out
}

func fnWMA(x []float64, k int) []float64 {
	out := nanSlice(len(x))
	denom := float64(k * (k + 1) / 2)
	for i := k - 1; i < len(x); i++ {
		sum := 0.0
		for j, v := range x[i-k+1 : i+1] {
			sum += float64(j+1) * v
		}
		if finite(sum) {
			out[i] = sum / denom
		}
	}
	return out
}

func fnDMA(x, weights []float64) []float64 {
	out := nanSlice(len(x))
	acc := math.NaN()
	for i, v := range x {
		w := weights[i]
		if !finite(v) || !finite(w) {
			continue
		}
		w = min(1, max(0, w))
		if math.IsNaN(acc) {
			acc = v
		} else {
			acc = w*v + (1-w)*acc
		}
		out[i] = acc
	}
	return out
}

func fnToprange(x []float64) []float64 {
	out := nanSlice(len(x))
	stack := make([]int, 0, len(x))
	boundary := -1
	for i, v := range x {
		if !finite(v) {
			boundary, stack = i, stack[:0]
			continue
		}
		for len(stack) > 0 && x[stack[len(stack)-1]] < v {
			stack = stack[:len(stack)-1]
		}
		prev := boundary
		if len(stack) > 0 {
			prev = stack[len(stack)-1]
		}
		out[i] = float64(i - prev - 1)
		stack = append(stack, i)
	}
	return out
}

func fnBarscount(x []float64) []float64 {
	out := nanSlice(len(x))
	count := 0.0
	for i, v := range x {
		if finite(v) {
			count++
			out[i] = count
		}
	}
	return out
}

func fnSum(x []float64, k int) []float64 {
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
			out[i] = sum
		}
	}
	return out
}

func fnStd(x []float64, k int) []float64 {
	// 总体标准差（除以 N），与前端 indicators.ts BOLL 口径一致
	n := len(x)
	out := nanSlice(n)
	sum, sumSq := 0.0, 0.0
	nans := 0
	for i := 0; i < n; i++ {
		if math.IsNaN(x[i]) {
			nans++
		} else {
			sum += x[i]
			sumSq += x[i] * x[i]
		}
		if i >= k {
			old := x[i-k]
			if math.IsNaN(old) {
				nans--
			} else {
				sum -= old
				sumSq -= old * old
			}
		}
		if i >= k-1 && nans == 0 {
			mean := sum / float64(k)
			variance := math.Max(0, sumSq/float64(k)-mean*mean)
			out[i] = math.Sqrt(variance)
		}
	}
	return out
}

func fnEMA(x []float64, k int) []float64 {
	n := len(x)
	out := nanSlice(n)
	alpha := 2.0 / float64(k+1)
	started := false
	poisoned := false
	validBars := 0
	ema := 0.0
	for i := 0; i < n; i++ {
		if math.IsNaN(x[i]) {
			if started {
				// 已起算后遇到缺口交易日，拒绝跨缺口伪造 EMA
				poisoned = true
			}
			continue
		}
		if poisoned {
			continue
		}
		if !started {
			ema = x[i]
			started = true
			validBars = 1
		} else {
			ema += alpha * (x[i] - ema)
			validBars++
		}
		if validBars >= k {
			out[i] = ema
		}
	}
	return out
}

func fnExtremum(x []float64, k int, isMax bool) []float64 {
	n := len(x)
	out := nanSlice(n)
	if k == 0 {
		best := math.NaN()
		for i, v := range x {
			if finite(v) {
				if math.IsNaN(best) || (isMax && v > best) || (!isMax && v < best) {
					best = v
				}
				out[i] = best
			}
		}
		return out
	}
	for i := k - 1; i < n; i++ {
		ok := true
		best := x[i-k+1]
		if !finite(best) {
			ok = false
		}
		for j := i - k + 2; j <= i && ok; j++ {
			if !finite(x[j]) {
				ok = false
				break
			}
			if (isMax && x[j] > best) || (!isMax && x[j] < best) {
				best = x[j]
			}
		}
		if ok {
			out[i] = best
		}
	}
	return out
}

// fnExist 三值语义：窗口内只要有任一根确认命中即返回 1（不因另一天缺数丢失已知命中）；
// 全部 k 根均确认未命中返回 0；否则（无命中且存在缺数或根数不足）返回 NaN。
func fnExist(x []float64, k int) []float64 {
	n := len(x)
	out := nanSlice(n)
	trueCnt, nanCnt := 0, 0
	for i := 0; i < n; i++ {
		if math.IsNaN(x[i]) {
			nanCnt++
		} else if x[i] != 0 {
			trueCnt++
		}
		if i >= k {
			old := x[i-k]
			if math.IsNaN(old) {
				nanCnt--
			} else if old != 0 {
				trueCnt--
			}
		}
		if trueCnt > 0 {
			out[i] = 1
		} else if i >= k-1 && nanCnt == 0 {
			out[i] = 0
		}
	}
	return out
}

// fnEvery 三值语义：窗口内只要有任一根确认未命中即返回 0；
// 全部 k 根均确认命中返回 1；否则返回 NaN。
func fnEvery(x []float64, k int) []float64 {
	n := len(x)
	out := nanSlice(n)
	falseCnt, nanCnt := 0, 0
	for i := 0; i < n; i++ {
		if math.IsNaN(x[i]) {
			nanCnt++
		} else if x[i] == 0 {
			falseCnt++
		}
		if i >= k {
			old := x[i-k]
			if math.IsNaN(old) {
				nanCnt--
			} else if old == 0 {
				falseCnt--
			}
		}
		if falseCnt > 0 {
			out[i] = 0
		} else if i >= k-1 && nanCnt == 0 {
			out[i] = 1
		}
	}
	return out
}

func fnCount(x []float64, k int) []float64 {
	n := len(x)
	out := nanSlice(n)
	cnt := 0
	if k == 0 {
		for i, v := range x {
			if finite(v) {
				if v != 0 {
					cnt++
				}
				out[i] = float64(cnt)
			}
		}
		return out
	}
	nans := 0
	for i := 0; i < n; i++ {
		if math.IsNaN(x[i]) {
			nans++
		} else if x[i] != 0 {
			cnt++
		}
		if i >= k {
			old := x[i-k]
			if math.IsNaN(old) {
				nans--
			} else if old != 0 {
				cnt--
			}
		}
		if i >= k-1 && nans == 0 {
			out[i] = float64(cnt)
		}
	}
	return out
}

// calcMACD 与前端 panels/dayk/indicators.ts 逐根同口径：
// EMA 从第一根有效收盘递推，前 slow-1 根输出 NaN，DEA 从首个有效 DIF 起算，柱 = 2*(DIF-DEA)。
// 起算后若遇到缺失交易日（NaN 缺口），后续输出维持 NaN，绝不跨缺口伪造递推。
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

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

// ValidateExpr ???????????????????????? ValidateExprWithCustom ???
func ValidateExpr(src string) error {
	_, err := Compile(src)
	return err
}

// ValidateExprWithCustom ???????????????
func ValidateExprWithCustom(src string, specs []CustomIndicatorSpec) error {
	_, err := CompileWithCustom(src, specs)
	return err
}

// RequiredHistoryBars ???????????????????????????????
func RequiredHistoryBars(src string) (int, error) {
	program, err := Compile(src)
	return program.RequiredBars(), err
}

// RequiredHistoryBarsWithCustom ????????????????????
func RequiredHistoryBarsWithCustom(src string, specs []CustomIndicatorSpec) (int, error) {
	program, err := CompileWithCustom(src, specs)
	return program.RequiredBars(), err
}

// ExtractExprFields ?????????????????????????
func ExtractExprFields(src string) ([]string, error) {
	program, err := Compile(src)
	return program.UsedIdents(), err
}

// EvalExpr returns numeric values on the input axis, preserving unknowns.
func EvalExpr(src string, s *Series) ([]float64, error) {
	program, err := Compile(src)
	if err != nil || s.Len() == 0 {
		return nil, err
	}
	return program.EvalValues(s), nil
}

func (s *Series) macdLine(fast, slow, signal, index int) []float64 {
	return s.onTradingBars(s.Close, func(x []float64) []float64 {
		return sharedLine("macd", [3]int{fast, slow, signal}, index, func() lineSet {
			a, b, c := calcMACD(x, fast, slow, signal)
			return lineSet{a, b, c}
		}, x)
	})
}

func crossing(a, b []float64, down bool) []float64 {
	if down {
		a, b = b, a
	}
	out := nanSlice(len(a))
	for i := 1; i < len(a); i++ {
		if math.IsNaN(a[i-1]) || math.IsNaN(b[i-1]) || math.IsNaN(a[i]) || math.IsNaN(b[i]) {
			continue
		}
		out[i] = boolNum(a[i-1] <= b[i-1] && a[i] > b[i])
	}
	return out
}

// EvalPlot preserves both operands of a comparison/crossing for the chart.
// Keep the same causal prefix and evaluate each operand only once.
func (p *Program) EvalPlot(s *Series) (values, left, right []float64) {
	view, offset := s.prefix(s.Len())
	switch x := p.root.(type) {
	case binaryNode:
		switch x.op {
		case tokGT, tokGE, tokLT, tokLE, tokEQ, tokNE:
			a, b := evalNode(x.left, view), evalNode(x.right, view)
			return evalBinary(x.op, a, b)[offset:], a[offset:], b[offset:]
		}
	case callNode:
		if x.name == "cross" || x.name == "cross_up" || x.name == "cross_down" {
			a, b := evalNode(x.args[0], view), evalNode(x.args[1], view)
			return crossing(a, b, x.name == "cross_down")[offset:], a[offset:], b[offset:]
		}
	}
	return p.EvalValues(s), nil, nil
}
