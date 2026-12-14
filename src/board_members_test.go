package main

import (
	"encoding/json"
	studies "guanlanweb/studies"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestMemberLifecycleAndFailures(t *testing.T) {
	historyFixture(t)
	const code = "300750.SZ"
	const id = "journal"
	rev := "a"
	var before boardState
	for _, c := range []struct {
		input, want string
		member      bool
	}{
		{"hit", "initial", true}, {"hit", "", true}, {"unknown", "pending", true}, {"unknown", "", true}, {"hit", "confirmed", true},
		{"miss", "exit", false}, {"hit", "reenter", true}, {"gone", "removed", false}, {"hit", "reenter", true}, {"miss", "exit", false},
		{"new", "", false}, {"hit", "enter", true},
	} {
		if c.input == "new" {
			rev = "b"
			c.input = "miss"
		}
		states := decisions{}
		if c.input != "gone" {
			states[code] = stockDecision{State: c.input}
		}
		data := obj{"date": "20261211", "cutoff": "14:32", "decisions": states, "observation": obj{"version": "v"}}
		if err := publishBoard(id, rev, data); err != nil {
			t.Fatal(err)
		}
		cur, e := readBoard(id)
		if e != nil || slices.Contains(cur.Codes, code) != c.member || slices.Contains(cur.Pending, code) != (c.member && c.input == "unknown") {
			t.Fatal(c, cur, e)
		}
		if c.want != "" {
			v, e := boardHistory(id, "", code)
			if e != nil {
				t.Fatal(e)
			}
			if got := v["batches"].([]changeBatch)[0].Changes[0].Kind; got != c.want {
				t.Fatal(c, got)
			}
		} else if before.Revision == rev && before.Last != cur.Last {
			t.Fatal("duplicated observation")
		}
		data["error"] = "failed"
		if publishBoard(id, rev, data) == nil {
			t.Fatal("failure committed")
		}
		again, e := readBoard(id)
		if e != nil || again.Calculated != cur.Calculated || again.Last != cur.Last {
			t.Fatal("last known state advanced on failure")
		}
		before = cur
	}
	if _, e := boardHistory(id, "../other", ""); e == nil {
		t.Fatal("invalid page accepted")
	}
}

func TestBoardFrozenDefinitionAndDependencies(t *testing.T) {
	historyFixture(t)
	put := func(expr string) {
		def := studies.CustomIndicatorSpec{ID: "testone", Name: "信号", Abbr: "D", Kind: "pane", Glossary: studies.TermGlossary{Summary: "示例"}, Outputs: []studies.CustomIndicatorOutput{{Key: "signal", Label: "信号", Type: "marker", Expression: expr}}}
		other := def
		other.ID = "unused"
		other.Name = "无关"
		other.Abbr = "U"
		if e := os.WriteFile(filepath.Join(dir, "chart-indicators.json"), toJSON([]studies.CustomIndicatorSpec{def, other}), 0600); e != nil {
			t.Fatal(e)
		}
	}
	put("close>1")
	raw := json.RawMessage(`{"scope":{"kind":"all"},"rules":[{"field":"fx1","op":"yes"}],"formulas":[{"id":"fx1","kind":"bool","expr":"exist(custom.testone.signal,2)"},{"id":"fx2","kind":"number","expr":"macd_dif()"}],"sort":"fx2","order":"asc","visible":["fx2"]}`)
	b, e := watchTransaction(&watchChange{Kind: "board", ID: "frozen", Name: "测试", Op: "create", Screen: raw})
	if e != nil {
		t.Fatal(e)
	}
	first := b.Boards[0]
	put("close>999")
	p, s, _, e := boardRequest(first, nil)
	if e != nil || s.needs("fx2") || s.plan.full || p.Get("sort") != "code" || len(s.frozen) != 1 {
		t.Fatal("unrelated dependency", p, s.plan, s.frozen, e)
	}
	hit, known := s.formulas[0].program.EvalLast(&studies.Series{Close: []float64{10, 12}})
	if !known || !hit {
		t.Fatal("frozen custom changed", s.frozen)
	}
	b, e = watchTransaction(&watchChange{Kind: "board", ID: "frozen", Name: "测试", Op: "save", Screen: raw})
	if e != nil || first.Revision == b.Boards[0].Revision {
		t.Fatal("no new revision", e)
	}
	if _, e := readDefinition(first.Revision); e != nil {
		t.Fatal("old definition unavailable")
	}
	_, s, _, e = boardRequest(b.Boards[0], nil)
	hit, known = s.formulas[0].program.EvalLast(&studies.Series{Close: []float64{10, 12}})
	if e != nil || !known || hit {
		t.Fatal("new version", e, hit, known)
	}
}
func TestZeroHitResearchAndDecisions(t *testing.T) {
	day := "20261211"
	identitySample(t, day)
	p := url.Values{"view": {"table"}, "fields": {"code"}, "decisions": {"1"}, "whole": {"1"}, "minprice": {"9999999"}}
	out, e := screenTable([]string{day, "20261210"}, day, p)
	if e != nil || out["count"] != 0 || len(out["decisions"].(decisions)) != out["scopeCount"] {
		t.Fatal(out, e)
	}
	page := researchPage{day, out["observation"].(obj), out["fields"].([]string), out["rows"].([]obj)}
	saved, e := page.store(str(out["pageId"]))
	if e != nil || saved["count"] != 0 {
		t.Fatal(e, page)
	}
	page.Observation["error"] = "bad"
	if _, e = page.store(contentID(toJSON(page))); e == nil {
		t.Fatal("error treated as empty")
	}
}
func TestBoardOnPublishedClose(t *testing.T) {
	for _, shuffle := range []bool{false, true} {
		src := &closingSource{identityTables: identitySample(t, handoffDay), shuffled: shuffle}
		src.identityTables["trade_cal"] = table{Items: [][]any{{"20261210"}, {handoffPrev}, {handoffDay}}}
		src.identityTables["stock_basicL"].Items[0][1] = "宁德时代"
		delete(mem, "pools"+handoffDay)
		client.Transport = src
		savedClock := now
		t.Cleanup(func() { now = savedClock })
		now = src.clock
		reset := func() {
			stream.frames = nil
			stream.window = nil
			stream.tape = nil
			stream.inputs = liveInputs{}
			stream.state = obj{}
			stream.version = 0
			stream.delay = 0
			stream.revision = 0
			stream.minuteRevision = 0
			stream.lastSync = time.Time{}
			stream.boardRevisions = nil
			settlement = closeBook{}
		}
		reset()
		t.Cleanup(reset)
		for id, where := range map[string]string{"revised": `{"field":"price","min":205,"max":205}`, "pool": `{"field":"in_zt","eq":true}`, "funds": `{"field":"main_net","min":40000000}`} {
			raw := json.RawMessage(`{"scope":{"kind":"all"},"rules":[],"where":` + where + `,"visible":[],"sort":"price","order":"desc"}`)
			if _, e := watchTransaction(&watchChange{Kind: "board", Op: "create", ID: id, Name: id, Screen: raw}); e != nil {
				t.Fatal(e)
			}
		}
		book, e := workerBook()
		if e != nil {
			t.Fatal(e)
		}
		var w boardWorker
		for k, tm := range closeTimes {
			src.step.Store(int32(k))
			stream.step()
			stream.maintain()
			w.refresh(t.Context(), book, feedStatus(), stream.boardRevisions)
			if k >= 8 {
				v, e := readBoard("revised")
				issue, _ := boardIssues.Load("revised")
				if e != nil || v.Last == "" || slices.Contains(v.Codes, stockB) != (k == 8) {
					t.Fatalf("%s %v %v %v", tm, v, issue, e)
				}
			}
			if k >= 5 {
				for id, code := range map[string]string{"pool": stockA, "funds": stockB} {
					v, e := readBoard(id)
					if e != nil || !slices.Contains(v.Codes, code) {
						issue, _ := boardIssues.Load(id)
						t.Errorf("late %s %v %v %v", id, v, issue, e)
					}
				}
			}
		}
		now = savedClock
		reset()
		h, e := boardHistory("revised", "", stockB)
		if e != nil || !strings.Contains(string(toJSON(h)), "exit") {
			t.Fatal(h, e)
		}
	}
}

func TestMemberMarkerReplayCutoff(t *testing.T) {
	historyFixture(t)
	const code = "300750.SZ"
	for _, step := range []struct{ at, state string }{{"10:05", "hit"}, {"14:32", "miss"}} {
		err := publishBoard("observed", "a", obj{"date": "20261211", "cutoff": step.at, "decisions": decisions{code: {State: step.state}}})
		if err != nil {
			t.Fatal(err)
		}
	}
	for _, cut := range []string{"10:01", "11:30", "15:00"} {
		v := map[string]float64{}
		err := boardMarkers("observed", "a", chartWindow{code: code, day: "20261211", until: cut}, []string{"2026-12-11"}, func(k, _, _, _ string, values []float64) { v[k] = values[0] })
		if err != nil || len(v) != 2 || (v["enter"] == 1) != (cut >= "10:05") || (v["exit"] == 1) != (cut >= "14:32") {
			t.Fatal(cut, v, err)
		}
	}
}

func TestCompletedBoardDependencyClock(t *testing.T) {
	historyFixture(t)
	for _, tc := range []struct {
		expr                   string
		completed, ignoreQuote bool
	}{
		{"exist(close>1,5)", true, true},
		{"exist(close>1,5)", false, false},
		{"exist(close>1,5) and close>ma(close,10)", true, false},
		{"count(close>1,5)>=2", true, true},
	} {
		s, e := parseTableRequest(url.Values{"fields": {"code"}, "formulas": {string(toJSON([]tableFormula{{ID: "fx1", Kind: "bool", Expr: tc.expr, Completed: tc.completed}}))}, "where": {`{"field":"fx1","eq":true}`}})
		if e != nil {
			t.Fatal(e)
		}
		key := func(at string, daily, fund uint64) string {
			return s.boardKey("20261211", obj{"at": at}, map[string]uint64{"daily": daily, "moneyflow_dc": fund})
		}
		if (key("a", 1, 1) == key("b", 1, 1)) != tc.ignoreQuote || key("a", 1, 1) == key("a", 2, 1) || key("a", 1, 1) != key("a", 1, 2) {
			t.Fatal(tc)
		}
	}
}

func TestBoardCommitAfterEditOrDelete(t *testing.T) {
	for _, op := range []string{"save", "delete"} {
		t.Run(op, func(t *testing.T) {
			historyFixture(t)
			c := watchChange{Op: "create", Kind: "board", ID: "changed", Name: "changed", Screen: json.RawMessage(`{"scope":{"kind":"all"},"rules":[],"visible":[],"sort":"code","order":"asc"}`)}
			b, e := watchTransaction(&c)
			if e != nil {
				t.Fatal(e)
			}
			done := make(chan struct{})
			var committed bool
			var err error
			resume := make(chan struct{})
			go func() {
				defer close(done)
				<-resume
				committed, err = publishIfCurrent(b.Version, b.Boards[0], obj{"date": "20261211", "decisions": decisions{}})
			}()
			c.Op = op
			c.Screen = json.RawMessage(`{"scope":{"kind":"all"},"rules":[],"where":{"field":"price","min":20},"visible":[],"sort":"code","order":"asc"}`)
			updated, e := watchTransaction(&c)
			close(resume)
			<-done
			if e != nil || err != nil || committed {
				t.Fatal(e, err, committed)
			}
			if _, e = os.Stat(boardDir(c.ID)); !os.IsNotExist(e) {
				t.Fatal("stale version written", e)
			}
			if op == "save" {
				ok, e := publishIfCurrent(updated.Version, updated.Boards[0], obj{"date": "20261211", "decisions": decisions{}})
				if !ok || e != nil {
					t.Fatal(ok, e)
				}
			}
		})
	}
}

func TestFullBoardCoalescing(t *testing.T) {
	at := time.Now()
	first := at.Add(fullBoardInterval)
	w := boardWorker{previous: map[string]boardRun{"one": {basis: "a", after: first}, "two": {basis: "b", after: first.Add(time.Second)}}}
	if w.deferQuote("one", "changed", at) || w.deferQuote("new", "a", at) || w.deferQuote("one", "a", first) {
		t.Fatal("new inputs or trailing update delayed")
	}
	if !w.deferQuote("two", "b", at) || !w.deferQuote("one", "a", at) || !w.wake.Equal(first) {
		t.Fatal("lost earliest pending quote", w.wake)
	}
}
