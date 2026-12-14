package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	studies "guanlanweb/studies"
	"io"
	"net/http"
	"os"
	"os/exec"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

const assetDay = "20261211"

var assetKey = minuteKey{"300750.SZ", assetDay, "1", false}

type minuteSource struct {
	sync.Mutex
	calls   []params
	respond func(name string, p params) (table, error)
}

func (s *minuteSource) RoundTrip(r *http.Request) (*http.Response, error) {
	defer r.Body.Close()
	var call struct {
		Name   string `json:"api_name"`
		Params params
		Fields string
	}
	if e := json.NewDecoder(r.Body).Decode(&call); e != nil {
		return nil, e
	}
	s.Lock()
	defer s.Unlock()
	s.calls = append(s.calls, call.Params)
	t, e := s.respond(call.Name, call.Params)
	if e != nil {
		return nil, e
	}
	if t.Fields == nil {
		t.Fields = strings.Split(call.Fields, ",")
	}
	b := toJSON(obj{"data": t, "code": 0})
	return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(b))}, nil
}
func minuteFixture(t *testing.T) (*minuteSource, func()) {
	t.Helper()
	identitySample(t, assetDay)
	s := new(minuteSource)
	client.Transport = s
	saved := now
	at, _ := time.ParseInLocation(time.DateTime, "2026-12-14 10:39:00", sh)
	now = func() time.Time { return at }
	t.Cleanup(func() { now = saved })
	memo("calendar"+sessionDate(now()), time.Hour, func() ([]string, error) { return []string{assetDay}, nil })
	memo("identities:"+assetDay, time.Hour, func() (*universe, error) {
		return &universe{day: assetDay, listed: map[string]bool{assetKey.code: true}}, nil
	})
	return s, func() { at = at.Add(3 * time.Minute) }
}

// Raw fixture rows bypass readMinuteDay. Supply the same cumulative
// facts once, just as the asset producer does for real consumers.
func minuteFixtureTable(day string, t table) table {
	t.totals = minuteTotals(day, t.Items, nil, 1)
	return t
}

func minuteBar(clock string, price float64, vol, amount any) []any {
	return []any{assetKey.code, iso(assetDay) + " " + clock + ":00", price, price, price, price, vol, amount}
}
func TestG08SharedMinuteDay(t *testing.T) {
	k := assetKey
	if path := os.Getenv("GUANLAN_MINUTE_REOPEN_TEST"); path != "" {
		dir = path
		apiKey = ""
		m, e := intraday(k.day, k.code, "09:59", false)
		if e != nil || len(m["rows"].([]obj)) != 30 || netCalls.Load() != 0 || minuteWrites.Load() != 0 || datasetReads.snapshot()["stk_mins"] != 0 {
			t.Fatal("cold read", e)
		}
		return
	}
	s, tick := minuteFixture(t)
	bars := [][]any{}
	for _, clock := range sessionKeys(1, "09:59") {
		bars = append(bars, minuteBar(clock, 10, 100., 1000.))
	}
	started := make(chan struct{})
	release := make(chan struct{})
	var first sync.Once
	s.respond = func(name string, p params) (table, error) {
		first.Do(func() { close(started); <-release })
		return table{Items: bars}, nil
	}
	writes, calcs := minuteWrites.Load(), minuteCalculations.Load()
	c := chartWindow{day: k.day, code: k.code, period: "1", until: "09:59"}
	var wg sync.WaitGroup
	for i := range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			switch i % 5 {
			case 0:
				m, e := intraday(k.day, k.code, c.until, false)
				if e != nil || len(m["rows"].([]obj)) != 30 {
					t.Errorf("minute %v", e)
				}
			case 1:
				result, e := c.minutes()
				if e != nil || len(result.bars) != 30 {
					t.Errorf("chart %v", e)
				}
			case 2:
				m, e := peerMinutes(&frame{date: k.day}, c.until, []string{k.code})
				if e != nil || len(m["items"].([]obj)) != 1 || len(m["items"].([]obj)[0]["points"].([]obj)) != 30 {
					t.Errorf("peer %v", e)
				}
			case 3:
				m, e := marketProcess(k.day, c.until, 1, table{}, nil)
				if e != nil || m.BarCount != 30 || m.Last[0].Amount != 30000 {
					t.Errorf("replay %v", e)
				}
			case 4:
				m, _, e := readMinuteDay(k.code, k.day, c.until, false, false)
				b, e2 := c.aggregateMinutes(m)
				if e != nil || e2 != nil || b.Amount != 30000 || b.Volume != 30 {
					t.Errorf("bar %v %v", e, e2)
				}
			}
		}()
	}
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("provider not reached")
	}
	close(release)
	wg.Wait()
	if len(s.calls) != 1 || minuteWrites.Load()-writes != 1 || minuteCalculations.Load()-calcs != 1 {
		t.Fatal("expected one provider read, write and computation", s.calls, minuteWrites.Load()-writes, minuteCalculations.Load()-calcs)
	}
	t.Log("20 concurrent consumers, 30 bars: 1 upstream request, 1 asset commit, 1 cumulative pass")
	cmd := exec.Command(os.Args[0], "-test.run=^TestG08SharedMinuteDay$")
	cmd.Env = append(os.Environ(), "GUANLAN_MINUTE_REOPEN_TEST="+dir)
	if b, e := cmd.CombinedOutput(); e != nil {
		t.Fatal("new process", e, string(b))
	}
	tick()
	s.respond = func(string, params) (table, error) { return table{}, fmt.Errorf("offline") }
	m, e := intraday(k.day, k.code, "10:00", false)
	if e != nil || len(m["rows"].([]obj)) != 30 || m["minuteTime"] != "2026-12-11 09:59:00" || len(s.calls) != 2 || s.calls[1]["start_date"] != "2026-12-11 09:59:00" || minuteWrites.Load() != writes+1 {
		t.Fatal("lost prefix", e, s.calls)
	}
	tick()
	s.respond = func(string, params) (table, error) {
		return table{Items: [][]any{minuteBar("10:00", 12, 100., 1200.), minuteBar("09:59", 11, 100., 1100.)}}, nil
	}
	repairMinutes()
	m, e = intraday(k.day, k.code, "10:00", false)
	if e != nil || len(s.calls) != 3 || len(m["rows"].([]obj)) != 31 || m["rows"].([]obj)[30]["cumAmount"] != 31300. || minuteWrites.Load() != writes+2 {
		t.Fatal("tail repair", e, s.calls)
	}
	if first, e := intraday(k.day, k.code, "09:59", false); e != nil || first["minuteClose"] != 11. || len(s.calls) != 3 {
		t.Fatal("replay cutoff", e)
	}
}
func TestG14MinuteTruncationAndRepair(t *testing.T) {
	k := assetKey
	s, tick := minuteFixture(t)
	bad := []any{"broken"}
	a, b, c := minuteBar("09:30", 10, 100., 1000.), minuteBar("09:31", 11, 100., 1100.), minuteBar("09:32", 14, 100., 1400.)
	wrong := slices.Clone(b)
	wrong[0] = "000001.SZ"
	s.respond = func(name string, p params) (table, error) {
		if p["offset"] != "" {
			return table{}, fmt.Errorf("second page failed")
		}
		return table{Items: [][]any{c, bad, wrong, a}, Has_more: true}, nil
	}
	m, e := intraday(k.day, k.code, "09:32", false)
	if e != nil || len(m["rows"].([]obj)) != 2 || m["rows"].([]obj)[1]["avg"] != nil || len(s.calls) != 2 || s.calls[1]["offset"] != "4" {
		t.Fatal("prefix", e, m, s.calls)
	}
	if f, ok := readCached[minuteFile](k.path(), 0); !ok || len(f.Bars) != 2 {
		t.Fatal("valid rows not persisted")
	}
	chart := chartWindow{day: k.day, code: k.code, until: "09:32", period: "1"}
	ma := func() *float64 {
		result, e := chart.series()
		if e != nil || len(result.bars) != 3 {
			t.Fatalf("chart %v", e)
		}
		lines, e := studies.Calculate(result.input, studies.Parameters{"ma": {"p1": 2}})
		if e != nil {
			t.Fatal(e)
		}
		return lines["ma"]["s1"][2]
	}
	if v := ma(); v != nil {
		t.Fatal("MA crossed gap", *v)
	}
	s.respond = func(name string, p params) (table, error) { return table{Items: [][]any{b}}, nil }
	revision := stream.minuteRevision
	tick()
	repairMinutes()
	m, e = intraday(k.day, k.code, "09:32", false)
	if e != nil || len(s.calls) != 3 || s.calls[2]["start_date"] != b[1] || s.calls[2]["end_date"] != b[1] || stream.minuteRevision != revision+1 {
		t.Fatal("gap scope", e, s.calls)
	}
	r := m["rows"].([]obj)
	if v := ma(); v == nil || *v != 12.5 {
		t.Fatal("chart failed to rebuild", v)
	}
	if len(r) != 3 || r[1]["avg"] != 10.5 || r[2]["avg"] != 11.667 {
		t.Fatal(r)
	}
	// A partial correction cannot erase verified fields. No duplicate keys or redundant commits.
	revision = stream.minuteRevision
	s.respond = func(string, params) (table, error) {
		return table{Items: [][]any{minuteBar("09:32", 15, 100., 1500.)}}, nil
	}
	for range 2 {
		days, partial, e := readMinuteAssets([]minuteKey{k}, minuteRead{from: "09:30", through: "09:32", force: true})
		if e != nil || partial || len(days[0].Bars) != 3 || stream.minuteRevision != revision+1 {
			t.Fatal("same key revision", e, partial)
		}
	}
	m, _ = intraday(k.day, k.code, "09:32", false)
	if m["minuteClose"] != 15. || m["rows"].([]obj)[2]["avg"] != 12. {
		t.Fatal(m)
	}
}
func TestG09GapAndAnchor(t *testing.T) {
	s, tick := minuteFixture(t)
	k := assetKey
	s.respond = func(name string, p params) (table, error) {
		return table{Items: [][]any{minuteBar("09:30", 9, 0., 0.), minuteBar("09:31", 10, 100., 1000.), minuteBar("09:32", 11, 100., nil), minuteBar("09:33", 14, 100., 1400.), minuteBar("09:34", 14, 0., 0.), minuteBar("09:35", 13, 100., 1300.)}}, nil
	}
	rows := func() []obj {
		m, e := intraday(k.day, k.code, "09:35", false)
		if e != nil {
			t.Fatal(e)
		}
		return m["rows"].([]obj)
	}
	r := rows()
	if len(r) != 6 || r[0]["avg"] != nil || r[1]["avg"] != 10. || r[2]["avg"] != nil || r[2]["vol"] != 1. || r[2]["close"] != 11. || r[3]["avg"] != nil || r[4]["cumShares"] != 300. || r[5]["cumAmount"] != nil {
		t.Fatal(r)
	}
	a := minuteAnchor{300, 3500, "verified test total"}
	if k.validAnchor("2026-12-10 09:33:00", a) || k.validAnchor("2026-12-11 09:33:20", a) || !k.validAnchor("2026-12-11 09:33:00", a) {
		t.Fatal("anchor eligibility")
	}
	// Exercise the actual persisted-asset reader, including invalid input.
	file, ok := readCached[minuteFile](k.path(), 0)
	if !ok {
		t.Fatal("missing minute file")
	}
	file.Anchors = map[string]minuteAnchor{"09:32": {Shares: 200, Amount: 2000}, "09:33": a}
	if err := save(k.path(), toJSON(file)); err != nil {
		t.Fatal(err)
	}
	minuteCache.Lock()
	minuteCache.slots[k].asset = nil // Reload only the file. Keep the open gap and its retry deadline.
	minuteCache.Unlock()
	r = rows()
	if r[2]["avg"] != nil || r[3]["avg"] != 11.667 || r[4]["avg"] != 11.667 || r[5]["avg"] != 12. {
		t.Fatal(r)
	}
	p, e := marketProcess(k.day, "09:35", 1, table{}, nil)
	if e != nil || p.Last[0].Amount != 4800 || p.Last[0].Shares != 400 || len(s.calls) != 1 {
		t.Fatal("replay anchor", e, p.Last, s.calls)
	}
	s.respond = func(string, params) (table, error) {
		return table{Items: [][]any{minuteBar("09:32", 11, 100., 1100.)}}, nil
	}
	tick()
	repairMinutes()
	r = rows()
	if len(s.calls) != 2 || r[2]["avg"] != 10.5 || r[3]["avg"] != 11.667 || r[5]["avg"] != 12. {
		t.Fatal("repaired totals", s.calls, r)
	}
}
func TestG14PagesAndEmpty(t *testing.T) {
	s, _ := minuteFixture(t)
	name := "limit_list_d"
	first := []any{assetDay, "000001.SZ", "平安银行", 10., 3., nil, "093200", nil, 1., 2., "U"}
	second := slices.Clone(first)
	second[1] = "300750.SZ"
	s.respond = func(string, params) (table, error) { return table{Items: [][]any{first}, Has_more: true}, nil }
	rows, e := limitList(assetDay)
	if e == nil || len(rows["zt"]) != 1 || rows["dt"] != nil || len(s.calls) != 2 {
		t.Fatal("repeated page incorrectly settled", e, rows)
	}
	s.respond = func(_ string, p params) (table, error) {
		if p["offset"] == "1" {
			return table{Items: [][]any{second}}, nil
		}
		return table{Items: [][]any{first}, Has_more: true}, nil
	}
	delete(mem, "limits"+assetDay)
	rows, e = limitList(assetDay)
	if e != nil || len(rows["zt"]) != 2 || rows["dt"] == nil {
		t.Fatal("page completion", rows, e)
	}
	s.respond = func(string, params) (table, error) { return table{}, nil }
	if _, e := ts("suspend_d", params{"trade_date": "20261209"}, "ts_code,trade_date", 0); e != nil {
		t.Fatal("confirmed empty", e)
	}
	if _, e := ts(name, params{"trade_date": "20261209"}, poolFields, 0); e == nil {
		t.Fatal("pending roster became an empty roster")
	}
	s.respond = func(string, params) (table, error) { return table{Fields: []string{"amount", "code"}}, nil }
	if _, e := requestPages(name, params{}, poolFields); e == nil {
		t.Fatal("wrong fields")
	}
}

func TestG08SharedWindowsAndRetryLimit(t *testing.T) {
	s, tick := minuteFixture(t)
	k := assetKey
	// One day in a chart history and the selected security must share the same slot.
	prev := k
	prev.day = "20261210"
	s.respond = func(string, params) (table, error) {
		var result table
		for _, clock := range sessionKeys(1, "15:00") {
			older := minuteBar(clock, 9, 100., 900.)
			older[1] = iso(prev.day) + " " + clock + ":00"
			result.Items = append(result.Items, minuteBar(clock, 10, 100., 1000.), older)
		}
		return result, nil
	}
	assets, partial, e := readMinuteAssets([]minuteKey{prev, k}, minuteRead{batch: true, history: true, from: "09:30", through: "15:00"})
	if e != nil || len(assets) != 2 || partial || len(s.calls) != 1 {
		t.Fatal(e, partial, s.calls)
	}
	for i, key := range []minuteKey{prev, k} {
		m, e := intraday(key.day, key.code, "09:30", false)
		if e != nil || m["minuteClose"] != float64(9+i) || len(s.calls) != 1 {
			t.Fatal("day leaked", e, m, s.calls)
		}
	}
	s.respond = func(string, params) (table, error) { return table{}, fmt.Errorf("offline") }
	if m, e := intraday("20261209", k.code, "09:31", false); e == nil || m != nil {
		t.Fatal(e, m)
	}
	for range 6 {
		tick()
		repairMinutes()
	}
	if len(s.calls) != 5 {
		t.Fatal("expected three scheduled retries only", s.calls)
	}
	if x := sessionKeys(60, "15:00"); !slices.Equal(x, []string{"09:30", "10:30", "11:30", "14:00", "15:00"}) {
		t.Fatal("crossed lunch break", x)
	}
}

func TestG14IntradayIsolation(t *testing.T) {
	k := assetKey
	rt := func(clock string) []any {
		return []any{k.code, "1MIN", iso(k.day) + " " + clock + ":00", 10., 10., 10., 10., 100., 1000.}
	}
	raw := table{Items: [][]any{rt("09:30"), rt("09:31"), rt("09:31"), rt("09:32"), rt("09:33"), {"broken"}}}
	v, e := clipDayBars(raw, k.code, k.day, "09:32", "1", nil)
	if e != nil || len(v.Items) != 2 || !v.Has_more || v.Items[1][1] != iso(k.day)+" 09:32:00" {
		t.Fatal(e, v)
	}
	a, _ := k.merge(&minuteDay{minuteFile: minuteFile{Bars: map[string]minuteRecord{}}}, v.Items, false, "first")
	a, _ = k.merge(a, [][]any{minuteBar("09:32", 12, 100., 1200.)}, true, "published")
	b, _ := k.merge(a, v.Items, false, "late")
	if b != a || b.Bars["09:32"].Row[5] != 12. {
		t.Fatal("realtime rolled back official bar")
	}
	c, _ := k.merge(b, [][]any{{k.code, iso(k.day) + " 09:32:00", nil, nil, nil, nil, nil, 1201.}}, true, "correction")
	if len(c.Bars) != 2 || c.Bars["09:32"].Row[5] != 12. || c.Bars["09:32"].Row[7] != 1201. || b.Bars["09:32"].Row[7] != 1200. {
		t.Fatal("field correction damaged original")
	}
}
