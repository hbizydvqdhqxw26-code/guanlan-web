package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// A single document commits the global list and all its relations together.
// watch.json stays intact as the source for the first successful transaction.
type watchBook struct {
	Version int               `json:"version"`
	Codes   []string          `json:"codes"`
	Added   map[string]string `json:"added"`
	Groups  []watchGroup      `json:"groups"`
	Plans   []watchSpec       `json:"plans"`
	Boards  []watchSpec       `json:"boards"`
}
type watchGroup struct {
	ID    string   `json:"id"`
	Name  string   `json:"name"`
	Codes []string `json:"codes"`
}
type watchSpec struct {
	Revision string          `json:"revision,omitempty"`
	ID       string          `json:"id"`
	Name     string          `json:"name"`
	Screen   json.RawMessage `json:"screen"`
}
type watchChange struct {
	Op       string          `json:"op"`
	Kind     string          `json:"kind"`
	ID       string          `json:"id"`
	Name     string          `json:"name"`
	Codes    []string        `json:"codes"`
	Position int             `json:"position"`
	Screen   json.RawMessage `json:"screen"`
	Version  *int            `json:"version"`
}

var watchMu sync.Mutex
var watchID = regexp.MustCompile("^[a-zA-Z0-9_-]{1,80}$")
var watchConflict = errors.New("自选已在其他窗口更新，请核对后重试")

func loadBook(path string) (watchBook, error) {
	var b watchBook
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		b = watchBook{Codes: []string{}, Groups: []watchGroup{}, Added: map[string]string{}, Plans: []watchSpec{}, Boards: []watchSpec{}}
		raw, e := os.ReadFile(filepath.Join(dir, "watch.json"))
		if os.IsNotExist(e) {
			return b, nil
		}
		if e != nil {
			return b, e
		}
		if e = json.Unmarshal(raw, &b.Codes); e != nil {
			return b, e
		}
	} else {
		if err != nil {
			return b, err
		}
		if err = json.Unmarshal(data, &b); err != nil {
			return b, err
		}
		if b.Version <= 0 {
			return b, fmt.Errorf("自选版本无效")
		}
	}
	if b.Codes == nil || b.Groups == nil || b.Added == nil || b.Plans == nil || b.Boards == nil {
		return b, fmt.Errorf("自选资料不完整，已保留原文件")
	}
	return b, nil
}
func watchTransaction(c *watchChange) (watchBook, error) {
	watchMu.Lock()
	defer watchMu.Unlock()
	path := filepath.Join(dir, "watchlists.json")
	b, err := loadBook(path)
	if err != nil || c == nil {
		return b, err
	}
	prev := toJSON(b)
	if err = b.apply(*c); err != nil {
		return watchBook{}, err
	}
	if bytes.Equal(prev, toJSON(b)) {
		return b, nil
	}
	if c.Version != nil && *c.Version != b.Version {
		return watchBook{}, watchConflict
	}
	if (c.Kind == "board" || c.Kind == "plan") && (c.Op == "save" || c.Op == "create") {
		for _, list := range [][]watchSpec{b.Plans, b.Boards} {
			for i := range list {
				if list[i].ID == c.ID && list[i].Revision == "" {
					if err := freezeScreen(&list[i]); err != nil {
						return watchBook{}, err
					}
				}
			}
		}
	}
	b.Version++
	if err = writeAtomicFile(path, toJSON(b)); err == nil {
		wakeBoards()
	}
	return b, err
}

func (b *watchBook) apply(c watchChange) error {
	c.Name = strings.TrimSpace(c.Name)
	if c.ID != "" && !watchID.MatchString(c.ID) {
		return fmt.Errorf("无效编号")
	}
	if utf8.RuneCountInString(c.Name) > 40 || strings.ContainsAny(c.Name, "\r\n\t") {
		return fmt.Errorf("名称最多 40 字，限单行")
	}
	for _, code := range c.Codes {
		if !validCode.MatchString(code) {
			return fmt.Errorf("无效证券代码 %q", code)
		}
	}
	if c.Kind == "plan" || c.Kind == "board" {
		return b.definition(c)
	}
	if c.Kind == "group" && c.ID == "" {
		return fmt.Errorf("缺少分组编号")
	}
	if c.Kind != "" && c.Kind != "group" {
		return fmt.Errorf("不支持此类名单")
	}
	i := slices.IndexFunc(b.Groups, func(g watchGroup) bool { return g.ID == c.ID })
	if c.Op == "create" || c.Op == "rename" {
		if c.ID == "" || c.Name == "" || c.Name == "全部自选" {
			return fmt.Errorf("请填写有效分组名")
		}
		for _, g := range b.Groups {
			if g.ID != c.ID && strings.EqualFold(g.Name, c.Name) {
				return fmt.Errorf("已有同名分组")
			}
		}
	}
	if c.Op == "create" {
		if i < 0 {
			i = len(b.Groups)
			b.Groups = append(b.Groups, watchGroup{c.ID, c.Name, []string{}})
		} else if b.Groups[i].Name != c.Name {
			return fmt.Errorf("分组编号已占用")
		}
		if len(c.Codes) == 0 {
			return nil
		}
		c.Op = "add"
	}
	if c.Op == "delete" && i < 0 {
		return nil
	}
	if c.ID != "" && i < 0 {
		return fmt.Errorf("固定分组不存在")
	}
	if i >= 0 {
		switch c.Op {
		case "delete":
			b.Groups = slices.Delete(b.Groups, i, i+1)
			return nil
		case "rename":
			b.Groups[i].Name = c.Name
			return nil
		case "move":
			if c.Position < 0 || c.Position >= len(b.Groups) {
				return fmt.Errorf("位置无效")
			}
			g := b.Groups[i]
			b.Groups = slices.Insert(slices.Delete(b.Groups, i, i+1), c.Position, g)
			return nil
		}
	}
	if len(c.Codes) == 0 {
		return fmt.Errorf("名单为空")
	}
	if c.Op == "toggle" && i < 0 && len(c.Codes) == 1 {
		c.Op = "add"
		if slices.Contains(b.Codes, c.Codes[0]) {
			c.Op = "remove"
		}
	}
	switch c.Op {
	case "add":
		stamp := time.Now().UTC().Format(time.RFC3339)
		b.Codes = mergeCodes(b.Codes, c.Codes, func(code string) { b.Added[code] = stamp })
		if i >= 0 {
			b.Groups[i].Codes = mergeCodes(b.Groups[i].Codes, c.Codes, nil)
		}
	case "remove":
		drop := map[string]bool{}
		for _, code := range c.Codes {
			drop[code] = true
		}
		erase := func(xs []string) []string { return slices.DeleteFunc(xs, func(code string) bool { return drop[code] }) }
		if i < 0 {
			b.Codes = erase(b.Codes)
			for code := range drop {
				delete(b.Added, code)
			}
		}
		for j, g := range b.Groups {
			if i < 0 || i == j {
				b.Groups[j].Codes = erase(g.Codes)
			}
		}
	default:
		return fmt.Errorf("未知自选操作")
	}
	return nil
}

func mergeCodes(old, add []string, record func(string)) []string {
	seen := make(map[string]bool, len(old)+len(add))
	for _, s := range old {
		seen[s] = true
	}
	for _, s := range add {
		if !seen[s] {
			old = append(old, s)
			seen[s] = true
			if record != nil {
				record(s)
			}
		}
	}
	return old
}

func (b *watchBook) definition(c watchChange) error {
	list := &b.Plans
	if c.Kind == "board" {
		list = &b.Boards
	}
	if c.ID == "" {
		return fmt.Errorf("缺少编号")
	}
	i := slices.IndexFunc(*list, func(s watchSpec) bool { return s.ID == c.ID })
	if c.Op == "delete" {
		if i >= 0 {
			*list = slices.Delete(*list, i, i+1)
		}
		return nil
	}
	if c.Name == "" {
		return fmt.Errorf("请填写名称")
	}
	for _, s := range *list {
		if s.ID != c.ID && strings.EqualFold(s.Name, c.Name) {
			return fmt.Errorf("名称已存在")
		}
	}
	if c.Op == "rename" && i >= 0 {
		(*list)[i].Name = c.Name
		return nil
	}
	if c.Op != "create" && (c.Op != "save" || i < 0) {
		return fmt.Errorf("方案或板块不存在")
	}
	var s struct {
		Scope struct {
			Kind, GroupID, Board string
			Codes                []string
		}
		Visible     []string
		Rules       []struct{ Field, Op, Value, End, Unit string }
		Formulas    []tableFormula
		Sort, Order string
	}
	if json.Unmarshal(c.Screen, &s) != nil || s.Visible == nil || s.Rules == nil || s.Sort == "" || (s.Order != "asc" && s.Order != "desc") {
		return fmt.Errorf("筛选定义不完整")
	}
	// Validate the references with the existing formula compiler. No market read.
	var table tableRequest
	if err := table.parseRules(string(toJSON(s.Formulas)), ""); err != nil {
		return err
	}
	for _, field := range append(s.Visible, s.Sort) {
		if !table.allows(field) {
			return fmt.Errorf("未知列 %s", field)
		}
	}
	for _, r := range s.Rules {
		if !table.boolean(r.Field) && !table.numeric(r.Field) {
			return fmt.Errorf("未知筛选字段 %s", r.Field)
		}
	}
	switch s.Scope.Kind {
	case "all", "SH", "SZ", "BJ", "主板", "创业板", "科创板":
	case "industry", "concept":
		if s.Scope.Board == "" {
			return fmt.Errorf("缺少市场板块")
		}
	case "group":
		if !slices.ContainsFunc(b.Groups, func(g watchGroup) bool { return g.ID == s.Scope.GroupID }) {
			return fmt.Errorf("固定分组不存在")
		}
	case "codes", "watch":
		if c.Kind == "board" {
			return fmt.Errorf("请先将该范围保存为固定分组")
		}
	default:
		return fmt.Errorf("不支持此来源范围")
	}
	v := watchSpec{ID: c.ID, Name: c.Name, Screen: c.Screen}
	if i >= 0 && c.Op == "create" && bytes.Equal((*list)[i].Screen, c.Screen) {
		v.Revision = (*list)[i].Revision
	}
	if i < 0 {
		*list = append(*list, v)
	} else {
		if c.Op == "create" && !bytes.Equal(toJSON((*list)[i]), toJSON(v)) {
			return fmt.Errorf("编号已占用")
		}
		(*list)[i] = v
	}
	return nil
}

// Keep legacy toggle strictly separate from explicit writes.
func watchlist(toggle string) ([]string, error) {
	var c *watchChange
	if toggle != "" {
		c = &watchChange{Op: "toggle", Codes: []string{toggle}}
	}
	b, err := watchTransaction(c)
	return b.Codes, err
}
func toggleWatch(w http.ResponseWriter, r *http.Request) {
	if r.Header.Get("X-Guanlan") != "watch" || r.Header.Get("Origin") != "http://"+r.Host {
		http.Error(w, "invalid watch request", 403)
		return
	}
	var c watchChange
	if code := r.URL.Query().Get("code"); code != "" {
		if !validCode.MatchString(code) {
			http.Error(w, "invalid watch request", 403)
			return
		}
		c = watchChange{Op: "toggle", Codes: []string{code}}
	} else {
		d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20))
		d.DisallowUnknownFields()
		if d.Decode(&c) != nil || d.Decode(new(any)) != io.EOF || c.Op == "toggle" || c.Version == nil {
			http.Error(w, "自选请求格式不正确", 400)
			return
		}
	}
	webReads.add("watch.write")
	b, err := watchTransaction(&c)
	if err != nil {
		status := 400
		if errors.Is(err, watchConflict) {
			status = 409
		}
		var path *os.PathError
		if errors.As(err, &path) {
			status = 500
		}
		http.Error(w, err.Error(), status)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(toJSON(b))
}
