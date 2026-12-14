package main

import (
	"encoding/json"
	"fmt"
	studies "guanlanweb/studies"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

type savedScreen struct {
	Scope struct{ Kind, GroupID, Board string }
	Rules []struct {
		Field, Op, Value, End, Unit string
		Or                          bool
		Enabled                     *bool
	}
	Where    json.RawMessage
	Formulas []tableFormula
	Q        string
}

type screenDefinition struct {
	Screen     json.RawMessage               `json:"screen"`
	Indicators []studies.CustomIndicatorSpec `json:"indicators"`
}

func definitionPath(id string) string { return filepath.Join(dir, "screen-definitions", id+".json") }
func readDefinition(id string) (screenDefinition, error) {
	var d screenDefinition
	if !sampleName.MatchString(id) {
		return d, fmt.Errorf("条件版本无效")
	}
	raw, e := os.ReadFile(definitionPath(id))
	if e != nil || contentID(raw) != id || json.Unmarshal(raw, &d) != nil || d.Indicators == nil {
		return d, fmt.Errorf("条件版本不可用 %s", id)
	}
	return d, nil
}

func freezeScreen(v *watchSpec) error {
	var s savedScreen
	if err := json.Unmarshal(v.Screen, &s); err != nil {
		return err
	}
	var spec tableRequest
	if strings.Contains(strings.ToLower(string(toJSON(s.Formulas))), "custom.") {
		lib, e := customLibrary()
		if e != nil {
			return e
		}
		spec.frozen = append([]studies.CustomIndicatorSpec{}, lib...)
	}
	if err := spec.parseRules(string(toJSON(s.Formulas)), string(s.Where)); err != nil {
		return err
	}
	d := screenDefinition{v.Screen, []studies.CustomIndicatorSpec{}}
	if spec.custom {
		refs := map[string]bool{}
		for _, f := range spec.formulas {
			for _, name := range f.program.UsedIdents() {
				if parts := strings.Split(name, "."); len(parts) == 3 && parts[0] == "custom" {
					refs[parts[1]] = true
				}
			}
		}
		for _, item := range spec.frozen {
			if refs[item.ID] {
				d.Indicators = append(d.Indicators, item)
			}
		}
	}
	data := toJSON(d)
	v.Revision = contentID(data)
	path := definitionPath(v.Revision)
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	if raw, err := os.ReadFile(path); err == nil && contentID(raw) == v.Revision {
		return nil
	}
	return writeAtomicFile(path, data)
}

// Current screens persist the exact validated WHERE tree sent to the
// stock table. Only pre-window watchlists lack this wire representation.
func (s savedScreen) legacyWhere() (string, error) {
	groups := []tableFilter{}
	group := tableFilter{}
	flush := func() {
		if len(group.All) > 0 {
			groups = append(groups, group)
			group = tableFilter{}
		}
	}
	for _, r := range s.Rules {
		if r.Or {
			flush()
		}
		if r.Enabled != nil && !*r.Enabled {
			continue
		}
		clause := tableFilter{Field: r.Field}
		value := func(raw string) (*float64, error) {
			raw = strings.TrimSpace(raw)
			switch r.Unit {
			case "万元":
				raw += "e4"
			case "亿元":
				raw += "e8"
			}
			n, e := strconv.ParseFloat(raw, 64)
			if e != nil || !finite(n) {
				return nil, fmt.Errorf("%s 范围无效", r.Field)
			}
			return &n, nil
		}
		switch r.Op {
		case "yes", "no":
			v := r.Op == "yes"
			clause.Eq = &v
		case "min", "max", "gt", "lt", "range", "eq":
			v, e := value(r.Value)
			if e != nil {
				return "", e
			}
			clause.Strict = r.Op == "gt" || r.Op == "lt"
			if r.Op != "max" && r.Op != "lt" {
				clause.Min = v
			}
			if r.Op != "min" && r.Op != "gt" {
				clause.Max = v
			}
			if r.Op == "range" {
				clause.Max, e = value(r.End)
				if e != nil {
					return "", e
				}
			}
		default:
			return "", fmt.Errorf("未知比较方式 %s", r.Op)
		}
		group.All = append(group.All, clause)
	}
	flush()
	if len(groups) == 0 {
		return "", nil
	}
	return string(toJSON(tableFilter{Any: groups})), nil
}

func boardRequest(board watchSpec, groups []watchGroup) (url.Values, tableRequest, bool, error) {
	var s savedScreen
	var spec tableRequest
	if err := json.Unmarshal(board.Screen, &s); err != nil {
		return nil, spec, false, err
	}
	p := url.Values{"view": {"table"}, "fields": {"code"}, "sort": {"code"}}
	if board.Revision != "" {
		p.Set("definition", board.Revision)
	}
	empty := false
	switch s.Scope.Kind {
	case "group":
		i := slices.IndexFunc(groups, func(g watchGroup) bool { return g.ID == s.Scope.GroupID })
		if i < 0 {
			return nil, spec, false, fmt.Errorf("来源分组不存在")
		}
		codes := slices.Clone(groups[i].Codes)
		slices.Sort(codes)
		empty = len(codes) == 0
		if !empty {
			p.Set("codes", strings.Join(codes, ","))
		}
	case "industry", "concept":
		if s.Scope.Board == "" {
			return nil, spec, false, fmt.Errorf("板块范围无效")
		}
		p.Set("board", s.Scope.Board)
	case "all":
	case "SH", "SZ", "BJ", "主板", "创业板", "科创板":
		p.Set("venue", s.Scope.Kind)
	default:
		return nil, spec, false, fmt.Errorf("动态板块范围无效")
	}
	if s.Q != "" {
		p.Set("q", s.Q)
	}
	where := string(s.Where)
	if where == "" {
		var e error
		where, e = s.legacyWhere()
		if e != nil {
			return nil, spec, false, e
		}
	}
	if where != "" {
		p.Set("where", where)
		var tree tableFilter
		if err := decodeScan(where, &tree); err != nil {
			return nil, spec, false, err
		}
		used := map[string]bool{}
		var mark func(tableFilter)
		mark = func(f tableFilter) {
			if f.Field != "" {
				used[f.Field] = true
			}
			for _, g := range f.All {
				mark(g)
			}
			for _, g := range f.Any {
				mark(g)
			}
		}
		mark(tree)
		fx := slices.DeleteFunc(s.Formulas, func(f tableFormula) bool { return !used[f.ID] })
		if len(fx) > 0 {
			p.Set("formulas", string(toJSON(fx)))
		}
	}
	spec, err := parseTableRequest(p)
	spec.membership = true
	return p, spec, empty, err
}
