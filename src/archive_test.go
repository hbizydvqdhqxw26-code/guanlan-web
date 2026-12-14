package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"
	"time"
)

func archiveFeed() *quoteFeed {
	return &quoteFeed{archive: &tapeLog{}, state: obj{}, changed: make(chan struct{})}
}

func publishPoint(q *quoteFeed, day, clock string) *frame {
	at := iso(day) + " " + clock + ".000000000"
	digest := sha256.Sum256([]byte(at))
	f := &frame{date: day, received: at, start: clock, end: clock, at: at, digest: digest, stockDigest: digest,
		rows:  []quote{{Code: assetKey.code, Close: 11, Prev: 10, High: 11, Pct: 10, stamp: clock, observedAt: at}},
		stats: obj{"total": 1, "up": 1, "down": 0, "flat": 0, "median": 10., "amount": 1000.}, sent: obj{"ztCount": 1, "dtCount": 0, "zbCount": 0}}
	q.finish(f, nil, obj{"phase": "盘中", "date": day}, time.Millisecond)
	return f
}

func TestG12OriginalAndEnrichment(t *testing.T) {
	historyFixture(t)
	q := archiveFeed()
	var f *frame
	for _, k := range sessionKeys(1, "11:30")[:100] {
		f = publishPoint(q, assetDay, k+":00")
	}
	q.finish(f, nil, obj{}, 0)
	next := *f
	next.at = f.at[:17] + "03.000000000"
	next.sent = obj{"ztCount": 0}
	next.factDigest = sha256.Sum256([]byte("ST"))
	next.digest = next.factDigest
	q.finish(&next, nil, obj{}, 0)
	q.finish(&next, nil, obj{}, 0)
	if len(q.tape) != 100 || f.observed[99]["atUp"] != 1 || q.tape[99]["atUp"] != 0 || len(q.frames) > 6 {
		t.Fatal("live tape or previous frame overwritten")
	}
	publishPoint(q, "20261214", "09:30:03")
	if len(q.tape) != 1 {
		t.Fatal("day changed")
	}
	calls := netCalls.Load()
	for range 3 {
		v, e := archiveQuery(url.Values{"date": {assetDay}})
		if e != nil || v["count"] != 100 {
			t.Fatal(e, v["count"])
		}
		last := v["rows"].([]obj)[99]
		if last["version"] != f.at || last["atUp"] != 1. || last["enrichment"].(obj)["version"] != next.at || last["enrichment"].(obj)["atUp"] != 0. || last["down"] != 0. || last["height"] != nil {
			t.Fatal(last)
		}
	}
	v, e := archiveQuery(url.Values{"date": {"20261214"}})
	if e != nil || v["count"] != 1 {
		t.Fatal(e)
	}
	v, e = archiveQuery(url.Values{"date": {assetDay}, "asof": {f.at}})
	if e != nil || v["status"] != "not_retained" || str(v["rebuild"]) != "observe date="+assetDay+" until=11:00" || netCalls.Load() != calls {
		t.Fatal(v, e)
	}
}

func TestG12FailedWrite(t *testing.T) {
	historyFixture(t)
	q := archiveFeed()
	publishPoint(q, assetDay, "10:00:00")
	root := dir
	dir = filepath.Join(root, "blocked")
	if e := os.WriteFile(dir, []byte("busy"), 0600); e != nil {
		t.Fatal(e)
	}
	publishPoint(q, assetDay, "10:01:00")
	status, _ := q.status()
	if status["archiveError"] == nil || len(q.tape) != 2 {
		t.Fatal("failed write hidden or quote dropped")
	}
	dir = root
	publishPoint(q, assetDay, "10:02:00")
	rows, _, e := readTape(assetDay, false)
	status, _ = q.status()
	if e != nil || status["archiveError"] != nil || len(rows) != 3 || rows[1]["time"] != "10:01:00" || rows[1]["marketAt"] == nil || q.tape[1]["sampleId"] != nil {
		t.Fatal("failed retry", e, status)
	}
}

func TestG12AbruptExit(t *testing.T) {
	if root := os.Getenv("GUANLAN_TAPE_TEST_DIR"); root != "" {
		dir = root
		q := archiveFeed()
		publishPoint(q, assetDay, "10:04:00")
		publishPoint(q, assetDay, "10:05:00")
		os.Exit(23)
	}
	historyFixture(t)
	cmd := exec.Command(os.Args[0], "-test.run=^TestG12AbruptExit$")
	cmd.Env = append(os.Environ(), "GUANLAN_TAPE_TEST_DIR="+dir)
	if e := cmd.Run(); e == nil || cmd.ProcessState == nil || cmd.ProcessState.ExitCode() != 23 {
		t.Fatal(e)
	}
	root, _ := observationDir(assetDay)
	h, err := os.OpenFile(filepath.Join(root, "tape.jsonl"), os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		t.Fatal(err)
	}
	_, err = h.WriteString("{\"time\":")
	if h.Close() != nil || err != nil {
		t.Fatal(err)
	}
	got, _, err := readTape(assetDay, false)
	if err != nil || len(got) != 2 {
		t.Fatal("committed prefix", err)
	}
	q := archiveFeed()
	publishPoint(q, assetDay, "10:05:00")
	publishPoint(q, assetDay, "10:06:00")
	got, _, err = readTape(assetDay, false)
	if err != nil || len(q.tape) != 3 || len(got) != 3 || got[2]["time"] != "10:06:00" || len(q.frames) != 2 {
		t.Fatal(err, len(got))
	}
}

func TestG12ResearchPage(t *testing.T) {
	historyFixture(t)
	sessionClock(t, func(t *testing.T) {
		time.Sleep(3*time.Hour + 2*time.Second)
		day := today()
		memo("calendar"+day, time.Hour, func() ([]string, error) { return []string{day, "19991231"}, nil })
		u := &universe{day: day, listed: map[string]bool{}, names: map[string]security{}, suspended: map[string]bool{}}
		f := &frame{date: day, at: iso(day) + " 11:00:01.000", received: iso(day) + " 11:00:00.100", end: "10:59:59", identity: u, stats: obj{}, limits: map[string][2]float64{}}
		for i := 1; i <= 50; i++ {
			c := fmt.Sprintf("%06d.SZ", i)
			u.names[c] = security{Name: c}
			u.listed[c] = true
			f.rows = append(f.rows, quote{Code: c, Name: c, Prev: 10, High: 12, Low: 10, Close: 11, Pct: 10, stamp: f.end, observedAt: f.at})
		}
		memo("dcSets19991231", time.Hour, func() (memberships, error) { return memberships{"BK1033.DC": u.listed}, nil })
		old, state := stream.frames, stream.state
		defer func() { stream.frames, stream.state = old, state }()
		stream.frames, stream.state = []*frame{f}, obj{"date": day}
		post := func(path string, body []byte, allowed bool) *httptest.ResponseRecorder {
			req := httptest.NewRequest("POST", "http://local/api/archive?"+path, bytes.NewReader(body))
			if allowed {
				req.Header.Set("Origin", "http://local")
				req.Header.Set("X-Guanlan", "archive")
			}
			res := httptest.NewRecorder()
			api(res, req)
			return res
		}
		args := "save=1&date=" + day + "&asof=" + url.QueryEscape(f.at) + "&board=BK1033.DC&fields=name,price,change_pct,amplitude"
		if post(args, nil, false).Code == 200 {
			t.Fatal("unintended write")
		}
		all, err := screenTable([]string{day, "19991231"}, day, url.Values{"view": {"table"}, "asof": {f.at}, "fields": {"code,price"}, "limit": {"1"}, "whole": {"1"}, "where": {`{"any":[{"field":"price","min":10}]}`}})
		if err != nil || len(all["rows"].([]obj)) != 50 {
			t.Fatal(err)
		}
		frozen := toJSON(researchPage{day, all["observation"].(obj), all["fields"].([]string), all["rows"].([]obj)})
		recent, _ := archiveQuery(url.Values{"date": {day}, "asof": {f.at}})
		if recent["status"] != "recent" {
			t.Fatal("recent window")
		}
		res := post(args, nil, true)
		var saved obj
		if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &saved) != nil || saved["count"] != 50. {
			t.Fatal(res.Code, res.Body.String())
		}
		id := str(saved["id"])
		params := url.Values{"date": {day}, "id": {id}}
		original, e := archiveQuery(params)
		if e != nil {
			t.Fatal(e)
		}
		before := toJSON(original)
		m := original["observation"].(obj)
		if m["version"] != f.at || m["source"] != "rt_k" || m["board"] != "BK1033.DC" || m["marketAt"] != iso(day)+" "+f.end || m["acquiredAt"] != f.received {
			t.Fatal(m)
		}
		calls := netCalls.Load()
		time.Sleep(24 * time.Hour)
		stream.frames = nil
		f.rows[0].Close = 200
		f.rows[0].High = 300
		clear(u.listed)
		clear(u.names)
		for range 3 {
			v, e := archiveQuery(params)
			if e != nil || !bytes.Equal(before, toJSON(v)) {
				t.Fatal("mutated sample", e)
			}
			for _, row := range v["rows"].([]obj) {
				if row["price"] != 11. || row["amplitude"] != 20. || row["name"] != row["code"] {
					t.Fatal(row)
				}
			}
		}
		found, e := archiveQuery(url.Values{"date": {day}, "asof": {f.at}})
		if e != nil || found["status"] != "saved" || len(found["samples"].([]obj)) != 1 {
			t.Fatal(e, found)
		}
		p := researchPage{day, m, original["fields"].([]string), original["rows"].([]obj)}
		if post("id="+id, toJSON(p), true).Code != 200 {
			t.Fatal("unchanged page must be idempotent")
		}
		// No original frame remains when the user finally saves the full result.
		if rec := post("id="+str(all["pageId"]), frozen, true); rec.Code != 200 {
			t.Fatal(rec.Body.String())
		}
		savedAll, e := archiveQuery(url.Values{"date": {day}, "id": {str(all["pageId"])}})
		if e != nil || len(savedAll["rows"].([]obj)) != 50 || savedAll["rows"].([]obj)[0]["price"] != 11. || savedAll["observation"].(obj)["version"] != f.at {
			t.Fatal(e)
		}
		p.Rows[0]["price"] = 100.
		if post("id="+id, toJSON(p), true).Code == 200 || netCalls.Load() != calls {
			t.Fatal("unverified overwrite or upstream request")
		}
	})
}

func TestG12MinuteRepair(t *testing.T) {
	source, _ := minuteFixture(t)
	q := archiveFeed()
	publishPoint(q, assetDay, "10:05:00")
	before, _, e := readTape(assetDay, false)
	if e != nil || len(before) != 1 {
		t.Fatal(e)
	}
	bands := table{Items: [][]any{{assetKey.code, assetDay, 10., 11., 9.}}}
	bars := [][]any{}
	for _, key := range sessionKeys(1, "10:07") {
		if key != "10:06" {
			bars = append(bars, minuteBar(key, 10, 100., 1000.))
		}
	}
	source.respond = func(string, params) (table, error) { return table{Items: bars}, nil }
	rebuildCut := func() processResult {
		a, e := marketProcess(assetDay, "10:07", 1, bands, nil)
		if e != nil {
			t.Fatal(e)
		}
		return a
	}
	a := rebuildCut()
	at, _ := time.ParseInLocation(time.DateTime, "2026-12-14 15:30:00", sh)
	now = func() time.Time { return at }
	bars = [][]any{minuteBar("10:06", 11, 100., 1100.)}
	b := rebuildCut()
	after, _, e := readTape(assetDay, false)
	if e != nil || len(b.Rows) != len(a.Rows)+1 || a.Received == b.Received || b.Received != at.Format(time.DateTime) || !bytes.Equal(toJSON(before), toJSON(after)) {
		t.Fatal(e, len(a.Rows), len(b.Rows), a.Received, b.Received, source.calls)
	}
	r := b.Rows[len(b.Rows)-2]
	if r["marketAt"] != iso(assetDay)+" 10:06:00" || r["acquiredAt"] != b.Received {
		t.Fatal(r)
	}
}

func TestG12SavedReconstructionAndRepair(t *testing.T) {
	source, advance := minuteFixture(t)
	const prev = "20261210"
	memo("bands"+assetDay, time.Hour, func() (table, error) { return table{Items: [][]any{{assetKey.code, assetDay, 10., 11., 9.}}}, nil })
	memo("limits"+prev, time.Hour, func() (map[string][]poolRow, error) { return map[string][]poolRow{"zt": {}}, nil })
	memo("historicalNames"+prev, time.Hour, func() (map[string]string, error) { return map[string]string{assetKey.code: "B"}, nil })
	bars := [][]any{minuteBar("09:30", 10, 100., 1000.), minuteBar("09:45", 10, 100., 1000.)}
	source.respond = func(name string, p params) (table, error) {
		if name != "stk_mins" {
			return table{}, fmt.Errorf("unexpected %s", name)
		}
		return table{Items: bars}, nil
	}
	cut := func() researchPage {
		f, err := replayFrame(assetDay, prev, "10:00")
		if err != nil || len(f.rows) != 1 {
			t.Fatal(err)
		}
		rows := []obj{{"code": assetKey.code, "price": f.rows[0].Close}}
		return researchPage{assetDay, f.observation(false, rows), []string{"code", "price"}, rows}
	}
	first := cut()
	id := contentID(toJSON(first))
	if _, err := first.store(id); err != nil {
		t.Fatal(err)
	}
	advance()
	bars = [][]any{minuteBar("10:00", 11, 100., 1100.)}
	repairMinutes()
	latest := cut()
	if len(source.calls) != 2 || latest.Rows[0]["price"] != 11. || latest.Observation["version"] == first.Observation["version"] || latest.Observation["marketAt"] != iso(assetDay)+" 10:00:00" || latest.Observation["acquiredAt"] == first.Observation["acquiredAt"] {
		t.Fatal(first, latest, source.calls)
	}
	stored, err := archiveQuery(url.Values{"date": {assetDay}, "id": {id}})
	if err != nil || stored["rows"].([]obj)[0]["price"] != 10. || stored["observation"].(obj)["kind"] != "reconstruction" || stored["observation"].(obj)["marketAt"] != iso(assetDay)+" 09:45:00" {
		t.Fatal(err, stored)
	}
}

func TestG12FullDay(t *testing.T) {
	if os.Getenv("GUANLAN_ARCHIVE_DAY") != "1" {
		t.Skip("opt-in fsync timing")
	}
	historyFixture(t)
	q := archiveFeed()
	var times []time.Duration
	start := time.Now()
	for _, base := range []string{"09:30:00", "13:00:00"} {
		at, _ := time.Parse("15:04:05", base)
		for i := 0; i <= 3600; i++ {
			clock := at.Add(time.Duration(2*i) * time.Second).Format("15:04:05")
			b := time.Now()
			publishPoint(q, assetDay, clock)
			times = append(times, time.Since(b))
		}
	}
	elapsed := time.Since(start)
	slices.Sort(times)
	root, _ := observationDir(assetDay)
	st, e := os.Stat(filepath.Join(root, "tape.jsonl"))
	if e != nil {
		t.Fatal(e)
	}
	calls := netCalls.Load()
	start = time.Now()
	v, e := archiveQuery(url.Values{"date": {assetDay}})
	read := time.Since(start)
	if e != nil || q.archive.err != nil || v["count"] != 7202 || netCalls.Load() != calls {
		t.Fatal(e, q.archive.err, v["count"])
	}
	t.Logf("n=%d bytes=%d total=%v mean=%v p95=%v read=%v upstream=%d", len(times), st.Size(), elapsed, elapsed/time.Duration(len(times)), times[len(times)*95/100], read, netCalls.Load()-calls)
}
