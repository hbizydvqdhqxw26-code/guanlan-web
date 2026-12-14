package main

import (
	"cmp"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	studies "guanlanweb/studies"
	"net/url"
	"slices"
	"strconv"
	"strings"
)

// The projection supported by screen view=table. The studies catalog also
// contains fields that require other datasets or historical computations.
var tableFields = strings.Fields(`code name exchange board list_date industry is_st suspended
	price pre_close open high low change_pct change_amount open_pct amplitude
	volume amount vwap total_shares float_shares total_mv float_mv turnover
	peak_pct from_high_pct vwap_bias_pct limit_up limit_down limit_up_dist_pct
	pe_ttm pb volume_ratio volume_ratio_rt referenceKind referenceSource priceSource tradeTime`)

// Expose only the catalog parameters that this table can actually evaluate.
// Derive both ratio controls from the same multiples, keeping their data sources distinct.
func tableConditions() obj {
	fields := obj{}
	for _, id := range slices.Concat(tableFields, scanFields) {
		key := id
		switch id {
		case "volume_ratio_rt":
			key = "volume_ratio"
		case "open", "high", "low", "pre_close", "limit_up", "limit_down":
			key = "price"
		}
		def, _ := studies.FieldByID(key)
		if !tableNumber(id) && !tableBool(id) {
			continue
		}
		kind := def.Kind
		if tableBool(id) {
			kind = "bool"
		} else if kind == "time" {
			kind = "number"
			def.Presets = nil
		}
		if kind == "" {
			kind = "number"
		}
		var ops []string
		if kind == "bool" {
			ops = []string{"=="}
		} else {
			for _, op := range []string{">=", "<=", "between"} {
				if len(def.Ops) == 0 || slices.Contains(def.Ops, op) {
					ops = append(ops, op)
				}
			}
		}
		// Table-specific shortcuts use the same units and inclusive operators
		// as the query. Never turn a strict catalog comparison into an inclusive one.
		minimum := func(v float64) studies.FieldBucket { return studies.FieldBucket{Op: ">=", Value: v} }
		maximum := func(v float64) studies.FieldBucket { return studies.FieldBucket{Op: "<=", Value: v} }
		var presets []studies.FieldBucket
		switch id {
		case "amount":
			presets = []studies.FieldBucket{minimum(1e8)}
		case "float_mv":
			presets = []studies.FieldBucket{maximum(150e8)}
		case "turnover":
			presets = []studies.FieldBucket{minimum(3)}
		case "volume_ratio_rt":
			presets = []studies.FieldBucket{minimum(1)}
		case "change_amount":
			presets = []studies.FieldBucket{minimum(1), maximum(-1)}
		case "open_pct", "vwap_bias_pct":
			presets = []studies.FieldBucket{minimum(1), minimum(3), maximum(-2)}
		case "peak_pct":
			presets = []studies.FieldBucket{minimum(3), minimum(5), minimum(10)}
		case "from_high_pct":
			presets = []studies.FieldBucket{maximum(-2), maximum(-5), maximum(-8)}
		case "volume":
			presets = []studies.FieldBucket{minimum(10000), minimum(100000), minimum(500000)}
		case "total_shares", "float_shares":
			presets = []studies.FieldBucket{maximum(1e8), maximum(5e8), minimum(1e9)}
		case "vwap":
			presets = []studies.FieldBucket{maximum(10), maximum(20), minimum(50)}
		}
		for _, b := range def.Presets {
			if slices.Contains(ops, b.Op) {
				presets = append(presets, b)
			}
		}
		summary := ""
		if def.Glossary != nil {
			summary = def.Glossary.Summary
		}
		switch id {
		case "price":
			if summary == "" {
				summary = "截至观察时点的最新原始成交价。"
			}
		case "open":
			summary = "当日首笔有效成交价，含开盘集合竞价。"
		case "high":
			summary = "当日截至观察时点的最高成交价。"
		case "low":
			summary = "当日截至观察时点的最低成交价。"
		case "pre_close":
			summary = "当日交易参考价，上市首日使用发行价。"
		case "change_amount":
			summary = "现价减去当日交易参考价，单位为元。"
		case "amplitude":
			summary = "（日内最高价 − 日内最低价）÷ 当日交易参考价 × 100%。"
		case "limit_up", "limit_down":
			summary = "当日有效的涨跌停价格，无价格限制时留空。"
		case "float_shares":
			summary = "当日有效流通股本，单位为股。"
		case "total_shares":
			summary = "当日有效总股本，单位为股。"
		case "pe_ttm":
			summary = "供应商日终滚动市盈率，按最近十二个月盈利计算。盘中和回放留空。"
		case "pb":
			summary = "供应商日终市净率，反映价格与每股净资产的比值。盘中和回放留空。"
		case "volume_ratio_rt":
			summary = "截至当前的每分钟成交量 ÷ 前五个交易日每分钟平均成交量。午休不计时，五日不齐时留空。"
		case "volume_ratio":
			summary = "供应商随日终数据发布的量比，盘中和回放不提供。"
		case "turnover":
			summary = "盘中累计成交股数 ÷ 当日流通股本 × 100%。普通收盘优先使用日终换手率。"
		case "change_pct":
			summary = "现价相对当日交易参考价的涨跌幅。"
		case "amount":
			summary = "截至观察时点的累计成交额。"
		case "float_mv":
			summary = "流通股本对应的市值。盘中按原始成交价计算。"
		case "total_mv":
			summary = "总股本对应的市值。盘中按原始成交价计算。"
		case "from_high_pct":
			summary = "现价相对日内最高价的变动。回撤 5% 以上选 ≤ −5%。"
		case "open_pct":
			summary = "开盘价相对当日交易参考价的涨跌幅。"
		case "vwap_bias_pct":
			summary = "现价相对当日成交均价的涨跌幅。"
		case "peak_pct":
			summary = "日内最高价相对交易参考价的涨跌幅。"
		case "volume":
			summary = "截至观察时点的累计成交量，1 手为 100 股。"
		case "limit_up_dist_pct":
			summary = "从现价到涨停价还需上涨的百分比。无价格限制时留空。"
		case "is_st":
			summary = "按观察日风险警示名单判断。名单不全时，未确认的证券计为未知。"
		case "suspended":
			summary = "按观察日全天停牌名单判断，临时停牌不计入。"
		case "vwap":
			summary = "同一时段的成交额除以累计成交股数。"
		}
		if more := scanSummary(id); more != "" {
			summary = more
		}
		fields[id] = obj{"kind": kind, "ops": ops, "scaleHint": def.ScaleHint, "presets": presets, "summary": summary,
			"histogram": def.Histogram || id == "total_mv" || id == "price" || id == "amplitude" || id == "volume"}
	}
	return obj{"fields": fields}
}

func tableNumber(field string) bool {
	if slices.Contains(scanFields, field) {
		return !tableBool(field)
	}
	if !slices.Contains(tableFields, field) {
		return false
	}
	if def, ok := studies.FieldByID(field); ok {
		return def.Kind == "number"
	}
	switch field {
	case "code", "name", "exchange", "list_date", "referenceKind", "referenceSource", "priceSource", "tradeTime":
		return false
	}
	return true
}

type tableCondition struct {
	field string
	op    string
	value any
}

type tableRequest struct {
	frozen        []studies.CustomIndicatorSpec
	membership    bool
	fields        []string
	sort          string
	asc           bool
	offset, limit int
	conditions    []tableCondition
	formulas      []tableFormula
	custom        bool
	where         *tableFilter
	deps          map[string]bool
	plan          scanPlan
}

func (s tableRequest) needs(field string) bool {
	return s.deps[field] || field == s.sort || slices.Contains(s.fields, field) ||
		slices.ContainsFunc(s.conditions, func(c tableCondition) bool { return c.field == field })
}

func parseTableRequest(p url.Values) (tableRequest, error) {
	s := tableRequest{fields: tableFields, sort: "amount", limit: 100}
	if id := p.Get("definition"); id != "" {
		def, err := readDefinition(id)
		if err != nil {
			return s, err
		}
		s.frozen = def.Indicators
	}
	if err := s.parseRules(p.Get("formulas"), p.Get("where")); err != nil {
		return s, err
	}
	for k, values := range p {
		if len(values) != 1 || k != "q" && strings.TrimSpace(values[0]) == "" {
			return s, fmt.Errorf("参数 %s 须有唯一非空值", k)
		}
		v := strings.TrimSpace(values[0])
		switch k {
		case "decisions":
			if v != "1" {
				return s, fmt.Errorf("decisions 应为 1")
			}
		case "definition", "formulas", "where", "view", "date", "asof", "until", "q", "board", "venue", "exchange", "codes":
		case "whole":
			if v != "1" || p.Get("offset") != "" && p.Get("offset") != "0" {
				return s, fmt.Errorf("完整结果须从首行开始")
			}
		case "fields":
			s.fields = nil
			for _, name := range strings.Split(v, ",") {
				name = strings.TrimSpace(name)
				if !s.allows(name) {
					return s, fmt.Errorf("不支持的字段 %q", name)
				}
				if !slices.Contains(s.fields, name) {
					s.fields = append(s.fields, name)
				}
			}
		case "sort":
			if !s.allows(v) {
				return s, fmt.Errorf("不支持的排序字段 %q", v)
			}
			s.sort = v
		case "order":
			if v != "asc" && v != "desc" {
				return s, fmt.Errorf("order 须为 asc 或 desc")
			}
			s.asc = v == "asc"
		case "offset", "limit":
			n, err := strconv.Atoi(v)
			if err != nil || n < 0 || k == "limit" && n == 0 {
				return s, fmt.Errorf("无效的 %s", k)
			}
			if k == "offset" {
				s.offset = n
			} else {
				s.limit = min(n, 6000)
			}
		default:
			if s.boolean(k) {
				b, err := strconv.ParseBool(v)
				if err != nil {
					return s, fmt.Errorf("%s 须为布尔值", k)
				}
				s.conditions = append(s.conditions, tableCondition{k, "=", b})
				continue
			}
			if !(strings.HasPrefix(k, "min") || strings.HasPrefix(k, "max")) || !s.numeric(k[3:]) {
				return s, fmt.Errorf("不支持的证券表参数 %q", k)
			}
			n, err := checkedFloat(v)
			if err != nil {
				return s, err
			}
			s.conditions = append(s.conditions, tableCondition{k[3:], k[:3], n})
		}
	}
	err := s.prepare()
	return s, err
}

func exchangeCode(v string) string {
	switch strings.ToUpper(strings.TrimSpace(v)) {
	case "SSE", "SH":
		return "SH"
	case "SZSE", "SZ":
		return "SZ"
	case "BSE", "BJ":
		return "BJ"
	}
	return ""
}

func tableScope(u *universe, point *deskObservation, p url.Values) ([]string, []string, error) {
	exchange := exchangeCode(p.Get("exchange"))
	if p.Has("exchange") && exchange == "" {
		return nil, nil, fmt.Errorf("无效的交易所")
	}
	venue := strings.TrimSpace(p.Get("venue"))
	venueExchange := exchangeCode(venue)
	if venue != "" && venueExchange == "" {
		board, _ := studies.FieldByID("board")
		if !slices.Contains(board.EnumOptions, venue) {
			return nil, nil, fmt.Errorf("无效的上市板块或交易所 %q", venue)
		}
	}
	var members map[string]bool
	if board := strings.TrimSpace(p.Get("board")); board != "" {
		var err error
		members, err = point.memberSet(strings.ToUpper(board))
		if err != nil {
			return nil, nil, err
		}
	}
	excluded := []string{}
	codes := u.listed
	if p.Has("codes") {
		codes = map[string]bool{}
		for _, raw := range strings.Split(p.Get("codes"), ",") {
			c := full(strings.ToUpper(strings.TrimSpace(raw)))
			if c == "" {
				return nil, nil, fmt.Errorf("证券代码不能为空")
			}
			if !u.listed[c] {
				excluded = append(excluded, c)
				continue
			}
			codes[c] = true
		}
		slices.Sort(excluded)
		excluded = slices.Compact(excluded)
	}
	scope := make([]string, 0, len(codes))
	for c := range codes {
		if members != nil && !members[c] || exchange != "" && c[7:] != exchange {
			continue
		}
		if venue != "" && c[7:] != venueExchange && boardFor(c) != venue {
			continue
		}
		scope = append(scope, c)
	}
	return scope, excluded, nil
}

// The same accessor supplies predicates, sort keys and the returned cells.
// False dominates an unknown value in an AND, independent of parameter order.
func (s tableRequest) matches(r *securityRow) studies.EvalOutcome {
	return s.matchWithProof(r, nil)
}
func (s tableRequest) matchWithProof(r *securityRow, proof *[][]any) studies.EvalOutcome {
	result := studies.EvalHit
	if s.where != nil {
		result = s.where.evaluate(r, proof)
		if result == studies.EvalMiss {
			return result
		}
	}
	for _, rule := range s.conditions {
		v := r.value(rule.field)
		if v == nil {
			result = studies.EvalUnknown
			continue
		}
		order := compareTableValue(v, rule.value, true)
		if rule.op == "=" && order != 0 || rule.op == "min" && order < 0 || rule.op == "max" && order > 0 {
			return studies.EvalMiss
		}
	}
	return result
}

func compareTableValue(x, y any, asc bool) int {
	if x == nil || y == nil {
		return cmp.Compare(boolInt(x == nil), boolInt(y == nil))
	}
	var order int
	switch a := x.(type) {
	case float64:
		order = cmp.Compare(a, y.(float64))
	case string:
		order = cmp.Compare(a, y.(string))
	case bool:
		order = cmp.Compare(boolInt(a), boolInt(y.(bool)))
	}
	if !asc {
		return -order
	}
	return order
}

func boolInt(v bool) int {
	if v {
		return 1
	}
	return 0
}

func screenTable(dates []string, day string, p url.Values) (obj, error) {
	spec, err := parseTableRequest(p)
	if err != nil {
		return nil, err
	}
	return executeTable(dates, day, p, spec)
}

type stockDecision struct {
	State   string  `json:"state"`
	Proof   [][]any `json:"proof,omitempty"`
	Signals any     `json:"signals,omitempty"`
}
type decisions map[string]stockDecision

func executeTable(dates []string, day string, p url.Values, spec tableRequest) (obj, error) {
	point, err := selectDeskObservation(dates, day, p)
	if err != nil {
		return nil, err
	}
	facts, err := point.section()
	if err != nil {
		return nil, err
	}
	u := facts.u
	scope, excluded, err := tableScope(u, point, p)
	if err != nil {
		return nil, err
	}
	whole := p.Get("whole") == "1"
	if whole {
		spec.limit = max(1, len(scope))
	}
	out := obj{"date": day, "cutoff": point.until, "anchor": point.anchor, "live": point.live(), "replay": point.replay,
		"scopeCount": len(scope), "excluded": excluded, "offset": spec.offset, "limit": spec.limit,
		"directoryIncomplete": u.directoryIncomplete, "suspensionUnknown": u.suspensionUnknown || u.suspended == nil}
	if point.live() && point.at != "" {
		out["at"], out["asof"], out["asOf"] = point.at, point.at, point.end
	}
	for _, key := range []string{"coverage", "sampleOnly", "error", "dailyBasic", "basicError"} {
		if v, ok := point.stats[key]; ok {
			out[key] = v
		}
	}
	search := strings.ToUpper(strings.TrimSpace(p.Get("q")))
	candidates := facts.selectRows(dates, scope, spec, search, out)
	total := len(candidates)
	type hit struct {
		row   *securityRow
		key   any
		proof [][]any
	}
	hits := make([]hit, 0, len(scope))
	unknown := 0
	var results decisions
	if spec.membership || p.Has("decisions") {
		results = make(decisions, total)
		out["decisions"] = results
	}
	if spec.plan.bars > 0 {
		// A definitive miss cannot become a hit by adding a missing historical fact.
		if results == nil {
			candidates = slices.DeleteFunc(candidates, func(r *securityRow) bool { return spec.matches(r) == studies.EvalMiss })
		}
		spec.history(dates, point, candidates, out)
	}
	for _, row := range candidates {
		var trace [][]any
		var proof *[][]any
		if (whole || results != nil) && spec.where != nil {
			proof = &trace
		}
		outcome := spec.matchWithProof(row, proof)
		if results != nil {
			results[row.Code] = stockDecision{[...]string{"unknown", "miss", "hit"}[outcome], trace, row.extra["_signals"]}
		}
		switch outcome {
		case studies.EvalHit:
			hits = append(hits, hit{row, row.value(spec.sort), trace})
		case studies.EvalUnknown:
			unknown++
		}
	}
	if spec.membership {
		out["observation"] = point.observation(point.live(), results)
		return out, nil
	}
	slices.SortFunc(hits, func(a, b hit) int {
		return cmp.Or(compareTableValue(a.key, b.key, spec.asc), cmp.Compare(a.row.Code, b.row.Code))
	})
	// 回取完整名单需要核对页外的成员和顺序，特别是没有实时版本号的收盘过渡。
	digest := sha256.New()
	for _, h := range hits {
		digest.Write([]byte(h.row.Code + "\n"))
	}
	out["listHash"] = fmt.Sprintf("%x", digest.Sum(nil))
	start := min(len(hits), spec.offset)
	page := hits[start:min(len(hits), start+spec.limit)]
	rows := make([]obj, 0, len(page))
	for _, h := range page {
		cells, _ := facts.cells(h.row, spec.fields)
		if signals := h.row.extra["_signals"]; signals != nil {
			// Canonical map order must survive a JSON browser round trip for pageId.
			var canonical obj
			if err := json.Unmarshal(toJSON(signals), &canonical); err != nil {
				return nil, err
			}
			cells["_signals"] = canonical
		}
		if len(h.proof) > 0 {
			cells["_proof"] = h.proof
		}
		rows = append(rows, cells)
	}
	meta := point.observation(point.live(), rows)
	meta["cutoff"], meta["anchor"] = point.until, point.anchor
	if out["error"] != nil {
		meta["error"] = out["error"]
	}
	keys := []string{"definition", "board", "formulas", "where", "sort", "order"}
	if whole {
		keys = append(keys, "exchange", "venue", "codes", "q")
		for _, rule := range spec.conditions {
			if rule.op == "=" {
				keys = append(keys, rule.field)
			} else {
				keys = append(keys, rule.op+rule.field)
			}
		}
		meta["listHash"], meta["scopeCount"], meta["unknown"], meta["miss"] = out["listHash"], len(scope), unknown, total-len(hits)-unknown
	}
	for _, field := range keys {
		if p.Has(field) {
			meta[field] = p.Get(field)
		}
	}
	if len(hits) == 0 {
		meta["listHash"] = out["listHash"]
	}
	out["fields"], out["observation"] = spec.fields, meta
	out["pageId"] = contentID(toJSON(researchPage{day, meta, spec.fields, rows}))
	out["miss"] = total - len(hits) - unknown
	out["rows"], out["count"], out["unknown"] = rows, len(hits), unknown
	return out, nil
}
