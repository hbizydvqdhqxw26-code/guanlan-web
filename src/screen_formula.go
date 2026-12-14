package main

import (
	"fmt"
	studies "guanlanweb/studies"
	"maps"
	"math"
	"slices"
	"strings"
)

// Validate exactly one projected formula through the same compiler and data
// planner used for a real scan, without a calendar, universe or quote request.
func planFormula(raw string, revision ...string) (tableRequest, error) {
	var s tableRequest
	if len(revision) > 0 && revision[0] != "" {
		d, err := readDefinition(revision[0])
		if err != nil {
			return s, err
		}
		s.frozen = d.Indicators
	}
	if err := s.parseRules(raw, ""); err != nil {
		return s, err
	}
	if len(s.formulas) != 1 {
		return s, fmt.Errorf("请提供一个公式")
	}
	s.fields = []string{s.formulas[0].ID}
	err := s.prepare()
	return s, err
}

func formulaInfo(raw string, revision ...string) (obj, error) {
	s, err := planFormula(raw, revision...)
	if err != nil {
		return nil, err
	}
	p := s.plan
	fields := []string{}
	for _, col := range []struct {
		id   uint
		name string
	}{
		{histOpen, "open"}, {histHigh, "high"}, {histLow, "low"}, {histClose, "close"},
		{histPrev, "prev_close"}, {histVolume, "volume"}, {histAmount, "amount"},
	} {
		if p.columns&(1<<col.id) != 0 {
			fields = append(fields, col.name)
		}
	}
	if p.prices {
		fields = append(fields, "adj_factor")
	}
	if p.events {
		fields = append(fields, "stk_limit")
	}
	return obj{"inputs": fields, "references": s.formulas[0].program.UsedIdents(), "snapshot": slices.Sorted(maps.Keys(p.scalars)), "bars": p.bars, "recursive": p.full, "eventBars": p.eventBars}, nil
}

type formulaExample struct {
	Group string `json:"group"`
	Label string `json:"label"`
	Expr  string `json:"expr"`
}

func screenFunctions() (obj, error) {
	list := []formulaExample{
		{"历史", "前一根收盘", "ref(close,1)"}, {"历史", "滞后", "lag(close,1)"}, {"历史", "上次成立时的值", "valuewhen(close > open,low)"}, {"历史", "距上次成立", "barslast(close > open)"}, {"历史", "累计有效根数", "barscount(close)"}, {"历史", "当前高点回看", "toprange(high)"},
		{"事件", "满足次数", "count(close > open,5)"}, {"事件", "至少一次", "exist(is_zt,10)"}, {"事件", "全部满足", "every(low > ref(low,1),5)"},
		{"事件", "金叉 / 上穿", "cross(close,ma(close,10))"}, {"事件", "上穿", "cross_up(close,ma(close,10))"}, {"事件", "下穿", "cross_down(close,ma(close,10))"},
		{"统计", "最高", "hhv(high,20)"}, {"统计", "最低", "llv(low,20)"}, {"统计", "求和", "sum(volume,5)"}, {"统计", "标准差", "std(close,20)"},
		{"均线", "简单均线", "ma(close,10)"}, {"均线", "指数均线", "ema(close,10)"}, {"均线", "算术平均", "sma(close,10)"}, {"均线", "加权均线", "wma(close,10)"}, {"均线", "动态均线", "dma(close,0.2)"},
		{"逻辑", "条件取值", "if(close > open,1,0)"}, {"逻辑", "绝对值", "abs(close-open)"}, {"逻辑", "较大值", "max(high,prev_close)"}, {"逻辑", "较小值", "min(low,prev_close)"}, {"逻辑", "求余", "mod(volume,10)"},
		{"指标", "MACD 快线", "macd_dif(12,26)"}, {"指标", "MACD 信号线", "macd_dea(12,26,9)"}, {"指标", "MACD 柱", "macd_hist(12,26,9)"},
		{"指标", "KDJ · K", "kdj_k(9,3,3)"}, {"指标", "KDJ · D", "kdj_d(9,3,3)"}, {"指标", "KDJ · J", "kdj_j(9,3,3)"},
		{"指标", "布林中轨", "boll_mid(20)"}, {"指标", "布林上轨", "boll_up(20,2)"}, {"指标", "布林下轨", "boll_dn(20,2)"}, {"指标", "相对强弱", "rsi(14)"},
	}
	chart := studies.ChartExamples()
	for _, name := range slices.Sorted(maps.Keys(chart)) {
		list = append(list, formulaExample{"图表", strings.ToUpper(name), chart[name]})
	}
	seen := map[string]bool{}
	for _, id := range slices.Concat([]string{"open", "high", "low", "close", "prev_close", "volume", "amount", "pct", "is_zt", "is_dt"}, studies.FormulaFields()) {
		if seen[id] {
			continue
		}
		seen[id] = true
		if _, err := planFormula(string(toJSON([]tableFormula{{ID: "fx1", Expr: id, Kind: "number"}}))); err != nil {
			continue
		}
		def, _ := studies.FieldByID(id)
		name := def.Label
		if name == "" {
			name = map[string]string{"close": "收盘价", "prev_close": "昨收", "open": "开盘价", "high": "最高价", "low": "最低价", "pct": "涨幅"}[id]
		}
		if name == "" {
			name = id
		}
		group := "日线"
		if snapshotField(id) {
			group = "快照"
		}
		list = append(list, formulaExample{group, name, id})
	}
	library, err := customLibrary()
	out := obj{}
	if err != nil {
		out["warning"] = "自定义指标库读取失败"
	}
	for _, spec := range library {
		for _, v := range spec.Outputs {
			expr := "custom." + spec.ID + "." + v.Key
			program, e := studies.CompileWithCustom(expr, library)
			if e != nil {
				continue
			}
			candidate := tableRequest{deps: map[string]bool{}, fields: []string{"fx1"}, formulas: []tableFormula{{ID: "fx1", program: program}}}
			if candidate.prepare() == nil {
				list = append(list, formulaExample{"自定义", spec.Name + " · " + v.Label, expr})
			}
		}
	}
	out["items"] = list
	return out, nil
}

// A chart reconstructs one formula. Its hits are independent of other filters
// and of the original saved result. Never substitute today's snapshot for history.
func screenPlot(c chartWindow, data chartSeries, start int, raw, where string, revision ...string) (*studies.EvalCustomIndicatorResult, string) {
	if c.period != "101" || c.index || data.adjust != "qfq" {
		return nil, "选股信号仅在个股前复权日 K 显示"
	}
	s, err := planFormula(raw, revision...)
	if err != nil {
		return nil, err.Error()
	}
	f := s.formulas[0]
	if len(s.plan.scalars) != 0 {
		return nil, "仅有当前截面，无法标记历史信号 · " + strings.Join(slices.Sorted(maps.Keys(s.plan.scalars)), "、")
	}
	var rule tableFilter
	if where != "" {
		if decodeScan(where, &rule) != nil || rule.Field != f.ID || rule.validate(&s, 0) != nil {
			return nil, "选股公式比较条件无效"
		}
	}
	input := data.input
	note := ""
	if s.plan.events {
		// Never mutate a shared chart series. Load any missing limits as one symbol
		// interval instead of requesting one market-wide file for each chart bar.
		input = studies.NewSeriesFromBars(c.code, data.bars)
		if missing := chartEventInputs(c, input, max(0, start-s.plan.eventBars+1)); missing > 0 {
			note = fmt.Sprintf("%d 根缺少限价依据，相关信号可能未知", missing)
		}
	}
	if f.Completed && c.anchor != c.day && input.Len() > 0 && input.Dates[input.Len()-1] == iso(c.day) {
		input = input.WindowEndingAt(input.Len()-1, input.Len())
		input.CompletedWindows = true
	}
	values, left, right := f.program.EvalPlot(input)
	plot := &studies.EvalCustomIndicatorResult{ID: "@screen", Name: f.Expr, Abbr: "选股公式", Kind: "pane", MinBars: s.plan.bars}
	add := func(key, label, kind, color string, values []float64) {
		line := studies.CustomIndicatorSeriesResult{Key: key, Label: label, Type: kind, Color: color, Values: studies.NullableValues(values[start:])}
		plot.Series = append(plot.Series, line)
	}
	if left != nil && f.Kind == "bool" {
		add("left", "左值", "line", "accent", left)
		add("right", "右值", "line", "warn", right)
	} else {
		if f.Kind == "bool" {
			for i, v := range values {
				if finite(v) {
					values[i] = float64(boolInt(v != 0))
				}
			}
		}
		add("value", "公式值", "line", "accent", values)
	}
	signals := f.program.SignalLines(input)
	for i, line := range signals {
		if f.Completed && input.CompletedWindows {
			line[len(line)-1] = math.NaN()
		}
		add(fmt.Sprintf("event%d", i+1), fmt.Sprintf("原始信号%d", i+1), "marker", "warn", line)
	}
	if where != "" || f.Kind == "bool" {
		hits := make([]float64, len(values))
		for i, x := range values {
			if !finite(x) {
				hits[i] = math.NaN()
				continue
			}
			var v any = x
			if f.Kind == "bool" {
				v = x != 0
			}
			hit := x != 0
			if where != "" {
				hit = rule.test(v) == studies.EvalHit
			}
			hits[i] = float64(boolInt(hit))
		}
		if len(signals) > 0 {
			add("hit", "窗口有效", "histogram", "accent", hits)
		} else {
			add("hit", "命中", "marker", "accent", hits)
		}
	}
	return plot, note
}

func chartEventInputs(c chartWindow, s *studies.Series, first int) int {
	pairs := map[string][]any{}
	if book, _ := openHistory(); book != nil {
		pairs = maps.Clone(book.codeBands(c.code))
	}
	if pairs == nil {
		pairs = map[string][]any{}
	}
	day := func(i int) string { return strings.ReplaceAll(s.Dates[i], "-", "") }
	from, to := "", ""
	for i := first; i < s.Len(); i++ {
		d := day(i)
		if _, ok := pairs[d]; ok {
			continue
		}
		if t, ok := published[table]("bands" + d); ok {
			for _, r := range t.Items {
				if len(r) == 5 && r[0] == c.code && r[1] == d {
					pairs[d] = r
					break
				}
			}
		}
		if pairs[d] == nil {
			if from == "" {
				from = d
			}
			to = d
		}
	}
	if from != "" {
		t, err := chartTable("stk_limit", params{"ts_code": c.code, "start_date": from, "end_date": to}, "ts_code,trade_date,pre_close,up_limit,down_limit", c.day)
		if err == nil {
			fetched := map[string][]any{}
			for _, r := range t.Items {
				if len(r) != 5 || r[0] != c.code {
					continue
				}
				d := str(r[1])
				if _, ok := pairs[d]; ok || d < from || d > to {
					continue
				}
				if prev, ok := fetched[d]; ok && (prev == nil || prev[3] != r[3] || prev[4] != r[4]) {
					fetched[d] = nil
				} else {
					fetched[d] = r
				}
			}
			maps.Copy(pairs, fetched)
		}
	}
	missing := 0
	for i := first; i < s.Len(); i++ {
		pair := pairs[day(i)]
		if pair == nil {
			missing++
			continue
		}
		high, close := s.RawPrices(i)
		b := scanBar{high: high, close: close}
		b.bindLimit(pair)
		s.IsZT[i], s.IsDT[i] = b.up, b.down
		if !finite(b.up) || !finite(b.down) {
			missing++
		}
	}
	return missing
}
