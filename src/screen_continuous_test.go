package main

import (
	"context"
	"fmt"
	studies "guanlanweb/studies"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"runtime/pprof"
	"slices"
	"sync"
	"testing"
	"time"
)

var processSeconds = func() float64 { return 0 }

func probeContinuous(t *testing.T, b *historyBook, dates []string) {
	dst := os.Getenv("GUANLAN_MACD_PROBE")
	day := dates[0]
	spec := func(expr string) tableRequest {
		s, e := parseTableRequest(url.Values{"fields": {"code,fx1"}, "formulas": {string(toJSON([]obj{{"id": "fx1", "kind": "bool", "expr": expr}}))}, "where": {`{"field":"fx1","eq":true}`}})
		if e != nil {
			t.Fatal(e)
		}
		return s
	}
	s := spec("macd_dif() > macd_dea()")
	point, e := selectDeskObservation(dates, day, url.Values{})
	if e != nil {
		t.Fatal(e)
	}
	facts, e := point.section()
	if e != nil {
		t.Fatal(e)
	}
	codes, _, e := tableScope(facts.u, point, url.Values{})
	if e != nil {
		t.Fatal(e)
	}
	rows := facts.selectRows(dates, codes, s, "", obj{})
	if len(rows) < 5000 {
		t.Fatal(len(rows))
	}
	if os.Getenv("GUANLAN_BOARD_LOAD") != "" {
		probeBoardLoad(t, b, dates, point, rows, s)
		return
	}
	orig := make([]float64, len(rows))
	for i, r := range rows {
		orig[i] = r.Close
	}
	heap := func() uint64 { var m runtime.MemStats; runtime.ReadMemStats(&m); return m.HeapAlloc >> 20 }
	profile := func(name string) *os.File {
		f, err := os.Create(filepath.Join(dst, name))
		if err != nil {
			t.Fatal(err)
		}
		return f
	}
	snapshot := func(name string) {
		// Diagnostic checkpoints only, outside measured rounds. Keep the caches live.
		runtime.GC()
		t.Log(name, "postGC MiB", heap())
		f := profile(name + ".heap")
		if err := pprof.WriteHeapProfile(f); err != nil {
			t.Fatal(err)
		}
		f.Close()
	}
	snapshot("warm")
	cpu := profile("scan.cpu")
	if err := pprof.StartCPUProfile(cpu); err != nil {
		t.Fatal(err)
	}
	defer func() { pprof.StopCPUProfile(); cpu.Close() }()
	nextBasis := map[string]float64{}
	endDay := dateID(dates[1])
	run := func(label string, round int, requests ...tableRequest) {
		for i, r := range rows {
			r.Close = orig[i] * (1 + float64(round)*0.0003)
		}
		n, k, a, h, l := netCalls.Load(), historyBlockReads.Load(), studies.MACDHistorySteps.Load(), studies.MACDHeadSteps.Load(), studies.LineBuilds()
		peak := heap()
		stop, done := make(chan struct{}), make(chan struct{})
		go func() {
			defer close(done)
			ticker := time.NewTicker(5 * time.Millisecond)
			defer ticker.Stop()
			for {
				select {
				case <-stop:
					return
				case <-ticker.C:
					peak = max(peak, heap())
				}
			}
		}()
		start, sec := time.Now(), processSeconds()
		var wg sync.WaitGroup
		hits := make([]int, len(requests))
		for j, req := range requests {
			wg.Go(func() {
				q := &scanInputs{book: b, end: endDay}
				if label == "next" {
					q.factors = nextBasis
				}
				result, err := q.run(req, rows, dates)
				if len(result.cells) != len(rows) {
					t.Error(err, len(result.cells))
				}
				for _, v := range result.cells {
					if v["fx1"] == true {
						hits[j]++
					}
				}
			})
		}
		wg.Wait()
		if (label == "move" || label == "boards" || label == "delayed") && (studies.MACDHistorySteps.Load() != a || studies.MACDHeadSteps.Load()-h > int64(len(rows))) {
			t.Fatal("unexpected historical recurrence or duplicate head", label)
		}
		elapsed, used := time.Since(start), processSeconds()-sec
		close(stop)
		<-done
		end := heap()
		t.Logf("%s %s %d wall=%v cpu=%.3f peak=%d end=%d steps=%d heads=%d builds=%d blocks=%d blocked=%d hits=%v", day, label, round, elapsed, used, max(end, peak), end, studies.MACDHistorySteps.Load()-a, studies.MACDHeadSteps.Load()-h, studies.LineBuilds()-l, historyBlockReads.Load()-k, netCalls.Load()-n, hits)
	}
	run("cold", 0, s)
	snapshot("cold")
	for i := 1; i <= 20; i++ {
		run("move", i, s)
	}
	snapshot("moves")
	run("boards", 21, s, spec("macd_hist()>0"), spec("cross(macd_dif(),macd_dea())"))
	snapshot("boards")
	run("delayed", 21, s)
	run("window", 21, spec("exist(cross(macd_dif(),macd_dea()),5) and volume>0"))
	run("params", 22, s, spec("macd_dif(6,13)>macd_dea(6,13,5)"))
	snapshot("params")
	old := b
	changed := *b
	changed.generation = "test-revision"
	// Republish one real block under a new segment identity in the private view.
	code := rows[len(rows)/2].Code
	seg := *b.files[0].historySegment
	seg.ByCode = map[string][]seriesBlock{code: seg.ByCode[code]}
	f := b.files[0]
	f.historySegment = &seg
	changed.files = append(append([]historyFile{}, b.files...), f)
	b = &changed
	run("revision", 23, s)
	snapshot("revision")
	endDay = dateID(day)
	for _, r := range rows {
		r.date = shift(day, 3)
		if value, ok := dailyStates.Load(r.Code); ok {
			nextBasis[r.Code] = value.(*dailyMACD).base
		}
	}
	run("next", 24, s)
	snapshot("next")
	b = old
	endDay = dateID(dates[1])
	for _, r := range rows {
		r.date = day
	}
	dailyStates.Clear()
	run("restart-cache", 0, s)
	snapshot("restart")
	// Compare every definite and unknown cell against the full series engine.
	q := &scanInputs{book: b, end: endDay}
	fast, _ := q.run(s, rows, dates)
	full := s
	full.plan.macd = nil
	ref, _ := q.run(full, rows, dates)
	for _, r := range rows {
		if fast.cells[r.Code]["fx1"] != ref.cells[r.Code]["fx1"] {
			t.Fatalf("full mismatch %s %v %v", r.Code, fast.cells[r.Code], ref.cells[r.Code])
		}
	}
	t.Log("full parity", len(rows))
	leading, unpriced := 0, 0
	for _, r := range rows {
		m, ok := dailyStates.Load(r.Code)
		if !ok || m.(*dailyMACD).missing == 0 || fast.cells[r.Code]["fx1"] != true {
			continue
		}
		pts, err := b.prefix(r.Code, b.start(r.Code, dateID(r.listed)), endDay, 0)
		if err != nil {
			t.Fatal(err)
		}
		started := false
		for _, pt := range pts {
			if !(pt.V[histFactor] > 0) {
				if started {
					t.Fatal("crossed factor gap", r.Code)
				}
				if pt.V[histClose] > 0 {
					unpriced++
				}
			} else if pt.V[histClose] > 0 {
				started = true
			}
		}
		leading++
	}
	t.Log("hits with leading missing factors", leading, "unadjustable trades", unpriced)
	wantBoards := map[string][]string{}
	wantUnknown := map[string]int{}
	for i, expr := range []string{"exist(is_zt,10)", "exist(td_bottom_confirm,5) and close>ma(close,10)", "exist(cross(macd_dif(),macd_dea()),5) and volume>ref(ma(volume,5),1)"} {
		a := url.Values{"view": {"table"}, "whole": {"1"}, "fields": {"code,fx1"}, "formulas": {oneFormula(expr, "bool")}, "where": {`{"field":"fx1","eq":true}`}}
		start, n := time.Now(), netCalls.Load()
		v, err := screenTable(dates, day, a)
		if err != nil || v["scopeCount"] != len(rows) {
			t.Fatal(err, v["scopeCount"])
		}
		id := fmt.Sprintf("real_window_%d", i)
		for _, row := range v["rows"].([]obj) {
			wantBoards[id] = append(wantBoards[id], str(row["code"]))
		}
		slices.Sort(wantBoards[id])
		wantUnknown[id] = v["unknown"].(int)
		screen := obj{"scope": obj{"kind": "all"}, "visible": []string{"amount"}, "sort": "amount", "order": "desc", "formulas": []obj{{"id": "fx1", "expr": expr, "kind": "bool"}}, "rules": []obj{{"field": "fx1", "op": "yes"}}, "where": obj{"field": "fx1", "eq": true}}
		if _, err := watchTransaction(&watchChange{Op: "create", Kind: "board", ID: id, Name: id, Screen: toJSON(screen)}); err != nil {
			t.Fatal(err)
		}
		t.Logf("combo %s hit=%v unknown=%v miss=%v wall=%s blocked=%d warning=%v", expr, v["count"], v["unknown"], v["miss"], time.Since(start), netCalls.Load()-n, v["historyError"])
	}

	book, err := workerBook()
	if err != nil {
		t.Fatal(err)
	}
	// Pin the asset calendar immediately before refresh. The full-market
	// limit lookup above can evict the calendar from the 80-entry memo.
	delete(mem, "calendar"+sessionDate(now()))
	memo("calendar"+sessionDate(now()), time.Hour, func() ([]string, error) { return dates, nil })
	var worker boardWorker
	reads := netCalls.Load()
	worker.refresh(t.Context(), book, obj{}, nil)
	for id, want := range wantBoards {
		state, err := readBoard(id)
		if err != nil || !slices.Equal(want, state.Codes) || state.Unknown != wantUnknown[id] {
			issue, _ := boardIssues.Load(id)
			t.Fatalf("board %s hits=%d/%d unknown=%d/%d %v %v", id, len(state.Codes), len(want), state.Unknown, wantUnknown[id], issue, err)
		}
		t.Logf("board %s matches all %d members and %d unknown", id, len(want), state.Unknown)
	}
	t.Log("three boards blocked", netCalls.Load()-reads)
}

// Drive the existing feed and board worker with changing heads from the local
// cross section. No network, wall-clock sessions or user watchlists required.
func probeBoardLoad(t *testing.T, b *historyBook, dates []string, point *deskObservation, rows []*securityRow, s tableRequest) {
	day := dates[0]
	q := &scanInputs{book: b, end: dateID(dates[1]), local: true}
	for j, i := range []int{0, 1, 0} {
		q.end = dateID(dates[1+i])
		for _, r := range rows {
			r.date = dates[i]
		}
		before := studies.MACDHistorySteps.Load()
		out, e := q.run(s, rows, dates)
		if e != nil {
			t.Fatal(e)
		}
		t.Log("query", dates[i], "steps", studies.MACDHistorySteps.Load()-before, out.actions)
		if j == 2 && studies.MACDHistorySteps.Load() != before {
			t.Fatal("history scan rewound live state")
		}
	}
	clock, err := time.ParseInLocation("20060102 15:04", day+" 10:32", sh)
	if err != nil {
		t.Fatal(err)
	}
	saved := now
	now = func() time.Time { return clock }
	defer func() { now = saved }()
	delete(mem, "calendar"+day)
	memo("calendar"+day, time.Hour, func() ([]string, error) { return dates, nil })
	const a = "exist(cross(macd_dif(),macd_dea()),5) and exist(td_bottom_confirm,5)"
	const k = "macd_dif()>macd_dea() and kdj_k(9,3,3)>kdj_d(9,3,3)"
	for i, expr := range []string{a, k, a, "macd_dif()>macd_dea()"} {
		id := fmt.Sprintf("load%d", i)
		screen := obj{"scope": obj{"kind": "all"}, "visible": []string{"amount"}, "sort": "amount", "order": "desc", "formulas": []obj{{"id": "fx1", "expr": expr, "kind": "bool"}}, "rules": []obj{{"field": "fx1", "op": "yes"}}, "where": obj{"field": "fx1", "eq": true}}
		if _, err := watchTransaction(&watchChange{Op: "create", Kind: "board", ID: id, Name: id, Screen: toJSON(screen)}); err != nil {
			t.Fatal(err)
		}
	}
	heap := func() uint64 { var m runtime.MemStats; runtime.ReadMemStats(&m); return m.HeapAlloc >> 20 }
	start, cpu, reads, steps, peak := time.Now(), processSeconds(), netCalls.Load(), studies.MACDHistorySteps.Load(), heap()
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	defer func() { cancel(); <-done }()
	var timings []time.Duration
	var publish time.Duration
	n := 24
	switch os.Getenv("GUANLAN_BOARD_LOAD") {
	case "short":
		n = 12
	case "soak":
		n = 90
	}
	for i := range n {
		begin := time.Now()
		f := &frame{date: day, rows: slices.Clone(point.rows), identity: point.identity, stats: point.stats, total: len(rows), end: clock.Add(time.Duration(i*2-180) * time.Second).Format("15:04:05")}
		f.at = iso(day) + " " + f.end + ".000"
		f.digest[0] = byte(i + 1)
		for j := range f.rows {
			f.rows[j].Close *= 1 + float64(i)*0.0003
		}
		then := time.Now()
		stream.finish(f, nil, obj{"date": day, "phase": "盘中"}, time.Millisecond)
		publish = max(publish, time.Since(then))
		if i == 0 {
			go func() { defer close(done); runBoards(ctx) }()
		}
		time.Sleep(250 * time.Millisecond)
		beginRead := time.Now()
		table, e := screenTable(dates, day, url.Values{"view": {"table"}, "asof": {f.at}, "fields": {"code,price"}, "sort": {"price"}, "limit": {"50"}})
		if e != nil || table["count"] != len(rows) {
			t.Fatal(e, table["count"])
		}
		timings = append(timings, time.Since(beginRead))
		for time.Since(begin) < 2*time.Second {
			peak = max(peak, heap())
			time.Sleep(50 * time.Millisecond)
		}
		if i%4 == 3 {
			stamps := []string{}
			for j := range 4 {
				id := fmt.Sprintf("load%d", j)
				r, _ := readBoard(id)
				issue, _ := boardIssues.Load(id)
				stamps = append(stamps, fmt.Sprintf("%s/%d/%v", r.AsOf, len(r.Codes), issue))
			}
			t.Logf("frame %d since=%v cpu=%.3f peak=%d end=%d steps=%d blocked=%d boards=%v", i+1, time.Since(start), processSeconds()-cpu, peak, heap(), studies.MACDHistorySteps.Load()-steps, netCalls.Load()-reads, stamps)
		}
	}
	cancel()
	<-done
	slices.Sort(timings)
	t.Logf("frames=%d maxPublish=%v tableMedian=%v tableMax=%v wall=%v cpu=%.3f peak=%d end=%d steps=%d blocked=%d", stream.version, publish, timings[n/2], timings[n-1], time.Since(start), processSeconds()-cpu, peak, heap(), studies.MACDHistorySteps.Load()-steps, netCalls.Load()-reads)
	if netCalls.Load() != reads {
		t.Error("unexpected provider call")
	}
	if int(stream.version) != n {
		t.Fatal("frames lost")
	}
	for i := range 4 {
		id := fmt.Sprintf("load%d", i)
		r, e := readBoard(id)
		if e != nil || r.AsOf == "" {
			t.Errorf("no observation %s %v", id, e)
		}
	}
	first, _ := readBoard("load0")
	twin, _ := readBoard("load2")
	if first.AsOf != twin.AsOf || !slices.Equal(first.Codes, twin.Codes) {
		t.Fatal("duplicate boards diverged")
	}
	if n > 12 && first.AsOf <= iso(day)+" 10:29:00.000" {
		t.Fatal("coalesced update not published")
	}
	runtime.GC() // only after measurement
	t.Log("postGC", heap())
}

func TestExpireOldSectionsOnMiss(t *testing.T) {
	old := mem
	defer func() { mem = old }()
	active := &entry{ready: make(chan struct{})}
	mem = map[string]*entry{"pending": active}
	read := func() (tableFacts, error) { return tableFacts{}, nil }
	memo("old", -time.Second, read)
	memo("current", time.Minute, read)
	if mem["old"] != nil || mem["current"] == nil || mem["pending"] != active {
		t.Fatal("expired section retained or pending/current computation evicted")
	}
}
