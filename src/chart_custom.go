package main

import (
	"encoding/json"
	"fmt"
	studies "guanlanweb/studies"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
)

var customLock sync.Mutex

func customLibrary() ([]studies.CustomIndicatorSpec, error) {
	b, e := os.ReadFile(filepath.Join(dir, "chart-indicators.json"))
	if os.IsNotExist(e) {
		return []studies.CustomIndicatorSpec{}, nil
	}
	if e != nil {
		return nil, e
	}
	var records []studies.CustomIndicatorSpec
	if e = json.Unmarshal(b, &records); e != nil {
		return nil, e
	}
	return records, nil
}
func chartCustom(s *studies.Series, ids string, start int) ([]studies.EvalCustomIndicatorResult, error) {
	if ids == "" {
		return []studies.EvalCustomIndicatorResult{}, nil
	}
	library, e := customLibrary()
	if e != nil {
		return nil, e
	}
	keys := strings.Split(ids, ",")
	if len(keys) > 24 {
		return nil, fmt.Errorf("自定义指标过多")
	}
	var compiled []*studies.CompiledCustomIndicator
	for _, id := range keys {
		i := slices.IndexFunc(library, func(x studies.CustomIndicatorSpec) bool { return x.ID == id })
		if i < 0 {
			return nil, fmt.Errorf("找不到自定义指标 %s", id)
		}
		c, e := studies.CompileCustomIndicator(library[i])
		if e != nil {
			return nil, e
		}
		compiled = append(compiled, c)
	}
	results := studies.EvalCustomIndicators(compiled, s, -1)
	for _, r := range results {
		for i := range r.Series {
			a := &r.Series[i]
			if len(a.Values) >= start {
				a.Values = a.Values[start:]
			}
			if len(a.Colors) > start {
				a.Colors = a.Colors[start:]
			} else {
				a.Colors = nil
			}
		}
	}
	return results, nil
}
func customAPI(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	if r.Header.Get("X-Guanlan") != "indicator" || (r.Header.Get("Origin") != "" && r.Header.Get("Origin") != "http://"+r.Host) {
		http.Error(w, "local only", 403)
		return
	}
	var req struct {
		Action, Formula string
		Spec            studies.CustomIndicatorSpec
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 65536)).Decode(&req) != nil {
		http.Error(w, "指标格式无效", 400)
		return
	}
	fail := func(e error) { w.WriteHeader(422); w.Write(toJSON(obj{"error": e.Error()})) }
	if req.Action == "validate" {
		parsed := studies.FormulaParseResult{}
		if strings.TrimSpace(req.Formula) != "" {
			parsed = studies.ParseTDXFormulaBlock(req.Formula)
		}
		w.Write(toJSON(obj{"spec": parsed.Spec, "parseErrors": parsed.Errors, "parseWarnings": parsed.Warnings, "validation": studies.ValidateCustomIndicator(req.Spec)}))
		return
	}
	customLock.Lock()
	defer customLock.Unlock()
	library, e := customLibrary()
	if e != nil {
		fail(e)
		return
	}
	i := slices.IndexFunc(library, func(x studies.CustomIndicatorSpec) bool { return x.ID == req.Spec.ID })
	switch req.Action {
	case "save":
		if _, e = studies.CompileCustomIndicator(req.Spec); e != nil {
			fail(e)
			return
		}
		req.Spec.UpdatedAt = now().Format("2006-01-02T15:04:05.000Z07:00")
		if i < 0 {
			library = append(library, req.Spec)
		} else {
			library[i] = req.Spec
		}
	case "delete":
		if i < 0 {
			fail(fmt.Errorf("指标不存在"))
			return
		}
		library = slices.Delete(library, i, i+1)
	default:
		fail(fmt.Errorf("无效操作"))
		return
	}
	f, e := os.CreateTemp(dir, "indicator-*")
	if e != nil {
		fail(e)
		return
	}
	defer os.Remove(f.Name())
	_, e = f.Write(toJSON(library))
	if ce := f.Close(); e == nil {
		e = ce
	}
	if e == nil {
		e = os.Rename(f.Name(), filepath.Join(dir, "chart-indicators.json"))
	}
	if e != nil {
		fail(e)
		return
	}
	w.Write(toJSON(req.Spec))
}
func chartCatalog() (obj, error) {
	list, e := customLibrary()
	return obj{"indicatorGlossary": studies.IndicatorGlossary(), "customIndicators": list}, e
}
