package main

import (
	"cmp"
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
	pe_ttm pb volume_ratio referenceKind referenceSource priceSource tradeTime`)

func tableNumber(field string) bool {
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
	fields        []string
	sort          string
	asc           bool
	offset, limit int
	conditions    []tableCondition
}

func (s tableRequest) needs(field string) bool {
	return field == s.sort || slices.Contains(s.fields, field) ||
		slices.ContainsFunc(s.conditions, func(c tableCondition) bool { return c.field == field })
}

func parseTableRequest(p url.Values) (tableRequest, error) {
	s := tableRequest{fields: tableFields, sort: "amount", limit: 100}
	for k, values := range p {
		if len(values) != 1 || k != "q" && strings.TrimSpace(values[0]) == "" {
			return s, fmt.Errorf("参数 %s 须有唯一非空值", k)
		}
		v := strings.TrimSpace(values[0])
		switch k {
		case "view", "date", "asof", "until", "q", "board", "venue", "exchange", "codes":
		case "fields":
			s.fields = nil
			for _, name := range strings.Split(v, ",") {
				name = strings.TrimSpace(name)
				if !slices.Contains(tableFields, name) {
					return s, fmt.Errorf("不支持的字段 %q", name)
				}
				if !slices.Contains(s.fields, name) {
					s.fields = append(s.fields, name)
				}
			}
		case "sort":
			if !slices.Contains(tableFields, v) {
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
		case "is_st", "suspended":
			b, err := strconv.ParseBool(v)
			if err != nil {
				return s, fmt.Errorf("%s 须为布尔值", k)
			}
			s.conditions = append(s.conditions, tableCondition{k, "=", b})
		default:
			if !(strings.HasPrefix(k, "min") || strings.HasPrefix(k, "max")) || !tableNumber(k[3:]) {
				return s, fmt.Errorf("不支持的证券表参数 %q", k)
			}
			n, err := checkedFloat(v)
			if err != nil {
				return s, err
			}
			s.conditions = append(s.conditions, tableCondition{k[3:], k[:3], n})
		}
	}
	return s, nil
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

func tableScope(u *universe, anchor string, p url.Values) ([]string, []string, error) {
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
		members, err = boardMembers(anchor, strings.ToUpper(board))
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
	result := studies.EvalHit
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
	point, err := selectDeskObservation(dates, day, p)
	if err != nil {
		return nil, err
	}
	u := point.identity
	if u == nil || u.listed == nil {
		u, err = identities(day)
		if err != nil {
			return nil, err
		}
		if !point.live() {
			bands, _ := priceBands(day)
			u = u.withBands(bands)
		}
	}
	scope, excluded, err := tableScope(u, point.anchor, p)
	if err != nil {
		return nil, err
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
	facts := point.tableFacts(u, scope, spec, search != "", out)
	type hit struct {
		row *securityRow
		key any
	}
	hits := make([]hit, 0, len(scope))
	unknown := 0
	for _, code := range scope {
		row := facts.row(code)
		if search != "" && !strings.Contains(strings.ToUpper(row.Name+" "+code+" "+row.Spell), search) {
			continue
		}
		switch spec.matches(row) {
		case studies.EvalHit:
			hits = append(hits, hit{row, row.value(spec.sort)})
		case studies.EvalUnknown:
			unknown++
		}
	}
	slices.SortFunc(hits, func(a, b hit) int {
		return cmp.Or(compareTableValue(a.key, b.key, spec.asc), cmp.Compare(a.row.Code, b.row.Code))
	})
	start := min(len(hits), spec.offset)
	page := hits[start:min(len(hits), start+spec.limit)]
	rows := make([]obj, 0, len(page))
	for _, h := range page {
		r := make(obj, len(spec.fields))
		for _, field := range spec.fields {
			r[field] = h.row.value(field)
		}
		if out["supplemented"] == true {
			r["priceSource"], r["tradeTime"] = h.row.value("priceSource"), h.row.value("tradeTime")
		}
		rows = append(rows, r)
	}
	out["rows"], out["count"], out["unknown"] = rows, len(hits), unknown
	return out, nil
}
