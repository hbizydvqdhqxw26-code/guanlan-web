package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestWatchMigrationAndRelations(t *testing.T) {
	old := dir
	dir = t.TempDir()
	defer func() { dir = old }()
	const a, b, c = "300750.SZ", "000001.SZ", "600000.SH"
	original := toJSON([]string{a, b})
	path := filepath.Join(dir, "watch.json")
	if err := os.WriteFile(path, original, 0600); err != nil {
		t.Fatal(err)
	}
	run := func(c watchChange) watchBook {
		t.Helper()
		book, e := watchTransaction(&c)
		if e != nil {
			t.Fatal(e)
		}
		return book
	}
	left := watchChange{Op: "create", ID: "a", Name: "成长", Codes: []string{a, c, c}}
	x := run(left)
	if x.Version != 1 || x.Added[c] == "" || len(x.Added) != 1 || !slices.Equal(x.Codes, []string{a, b, c}) || run(left).Version != 1 {
		t.Fatal(x)
	}
	x = run(watchChange{Op: "create", ID: "b", Name: "观察", Codes: []string{b, c}})
	if x = run(watchChange{Op: "move", ID: "b", Position: 0}); x.Groups[0].ID != "b" {
		t.Fatal(x)
	}
	if x = run(watchChange{Op: "remove", ID: "a", Codes: []string{c}}); len(x.Codes) != 3 || !slices.Equal(x.Groups[1].Codes, []string{a}) || len(x.Groups[0].Codes) != 2 {
		t.Fatal(x)
	}
	run(watchChange{Op: "add", ID: "a", Codes: []string{c}})
	x = run(watchChange{Op: "remove", Codes: []string{c}})
	if len(x.Codes) != 2 || len(x.Added) != 0 || len(x.Groups[0].Codes) != 1 || len(x.Groups[1].Codes) != 1 {
		t.Fatal(x)
	}
	x = run(watchChange{Op: "delete", ID: "b"})
	if len(x.Codes) != 2 || len(x.Groups) != 1 {
		t.Fatal(x)
	}
	stale := 1
	if _, err := watchTransaction(&watchChange{Op: "remove", Codes: []string{a}, Version: &stale}); !errors.Is(err, watchConflict) {
		t.Fatal(err)
	}
	if _, err := watchTransaction(&watchChange{Op: "add", Codes: []string{c, "BAD"}}); err == nil {
		t.Fatal("invalid batch accepted")
	}
	data, e := os.ReadFile(path)
	if e != nil || !bytes.Equal(data, original) {
		t.Fatal("legacy changed")
	}
	saved := filepath.Join(dir, "watchlists.json")
	again, e := loadBook(saved)
	if e != nil || !bytes.Equal(toJSON(x), toJSON(again)) {
		t.Fatal(again, e)
	}
	if e = os.WriteFile(saved, []byte("{"), 0600); e != nil {
		t.Fatal(e)
	}
	if _, err := watchTransaction(&left); err == nil {
		t.Fatal("corrupt source overwritten")
	}
}
func TestWatchHTTPBatchAndSpecs(t *testing.T) {
	old := dir
	dir = t.TempDir()
	defer func() { dir = old }()
	post := func(c watchChange, origin string, status int) watchBook {
		t.Helper()
		w := httptest.NewRecorder()
		r := httptest.NewRequest("POST", "http://localhost/api/watch", bytes.NewReader(toJSON(c)))
		r.Header.Set("Origin", origin)
		r.Header.Set("X-Guanlan", "watch")
		toggleWatch(w, r)
		if w.Code != status {
			t.Fatal(w.Code, w.Body.String())
		}
		var b watchBook
		if status == 200 {
			if err := json.Unmarshal(w.Body.Bytes(), &b); err != nil {
				t.Fatal(err)
			}
		}
		return b
	}
	const local = "http://localhost"
	v := 0
	c := watchChange{Op: "create", ID: "g", Name: "组合", Version: &v}
	for i := range 401 {
		c.Codes = append(c.Codes, fmt.Sprintf("%06d.SZ", i+1))
	}
	post(c, "http://elsewhere", 403)
	post(c, local, 200)
	b := post(c, local, 200)
	if len(b.Codes) != 401 || len(b.Groups[0].Codes) != 401 || b.Version != 1 {
		t.Fatal("batch")
	}
	v = 1
	spec := func(kind string) json.RawMessage {
		return toJSON(obj{"scope": obj{"kind": kind, "groupId": "g"}, "sort": "amount", "order": "desc", "rules": []obj{}, "visible": []string{"price"}})
	}
	c = watchChange{Op: "create", Kind: "board", ID: "x", Name: "观察", Screen: spec("dynamic"), Version: &v}
	post(c, local, 400)
	c.Screen = toJSON(obj{"scope": obj{"kind": "all"}, "visible": []string{"fx2"}, "rules": []obj{}, "sort": "code", "order": "asc"})
	post(c, local, 400)
	c.Screen = spec("group")
	post(c, local, 200)
	v++
	c.Kind = "plan"
	c.ID = "p"
	post(c, local, 200)
	v++
	c.Op = "save"
	c.Screen = spec("all")
	b = post(c, local, 200)
	if bytes.Equal(b.Boards[0].Screen, b.Plans[0].Screen) || len(b.Codes) != 401 {
		t.Fatal("coupled definitions")
	}
}
