package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

func sampleFrame(at string, n byte) *frame {
	return &frame{depth: map[string]l1{"300750.SZ": {Time: "2026-12-11 " + at}}, at: at, date: "20261211", end: at, stats: obj{"median": float64(n)}, rows: []quote{{Code: "300750.SZ", Close: 200, Pct: float64(n), Amount: float64(n) * 100}}, digest: [32]byte{n}}
}
func TestPublishAndRecovery(t *testing.T) {
	q := quoteFeed{changed: make(chan struct{})}
	q.finish(sampleFrame("10:00:00", 1), nil, obj{}, time.Second)
	_, ch := q.status()
	var wg sync.WaitGroup
	for range 64 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			x, e := q.read("10:00:00")
			if e != nil || x == nil || x.at != "10:00:00" {
				t.Error("read version")
			}
		}()
	}
	q.finish(sampleFrame("10:00:00", 1), nil, obj{}, time.Second)
	<-ch
	wg.Wait()
	if q.version != 1 || q.state["duplicate"] != true || len(q.frames) != 1 {
		t.Fatal("duplicate")
	}
	q.finish(nil, fmt.Errorf("429"), obj{}, time.Second)
	if q.delay != time.Minute || q.state["error"] == nil {
		t.Fatal(q.state)
	}
	q.finish(sampleFrame("09:59:57", 2), nil, obj{}, time.Second)
	if q.version != 1 || q.state["error"] == nil {
		t.Fatal("backfill accepted")
	}
	q.finish(sampleFrame("10:05:01", 3), nil, obj{}, time.Second)
	if q.state["error"] != nil || q.version != 2 || q.frames[0].base == nil {
		t.Fatal("recovery")
	}
	row := obj{}
	q.frames[0].changes("300750.SZ", row)
	if row["deltaAmount"] != 200. || row["deltaPct"] != 2. || row["deltaRelative"] != 0. {
		t.Fatal(row)
	}
	for i := 6; i < 115; i++ {
		q.finish(sampleFrame(minuteLabel(600+i)+":00", byte(i)), nil, obj{}, time.Second)
	}
	if len(q.frames) > 6 || len(q.window) > 7 {
		t.Fatal("unbounded")
	}
	if _, e := q.read("10:00:00"); e == nil {
		t.Fatal("expired")
	}
	q.finish(sampleFrame("13:00:00", 200), nil, obj{}, time.Second)
	if q.frames[0].base != nil {
		t.Fatal("lunch gap")
	}
	for _, tc := range []struct {
		at, end string
		due     bool
	}{{"09:29:59", "", false}, {"09:30:00", "", true}, {"11:30:01", "11:29:58", true}, {"11:31:00", "11:30:00", true}, {"12:10:00", "11:30:00", false}, {"12:55:00", "11:30:00", true}, {"15:30:00", "15:00:00", false}, {"13:00:00", "11:30:00", true}, {"15:00:01", "14:59:59", true}, {"15:02:00", "15:00:00", true}} {
		at, _ := time.ParseInLocation(time.DateTime, "2026-12-11 "+tc.at, sh)
		d := sessionDate(at)
		test := quoteFeed{state: obj{"date": d, "phase": "盘中"}}
		if tc.end != "" {
			test.frames = []*frame{{date: d, end: tc.end}}
		}
		if tc.at == "15:02:00" {
			test.state["phase"] = "已收盘"
		}
		if test.due(sessionPhase(at, d, true), d, at) != tc.due {
			t.Fatal(tc)
		}
	}
}
func TestStrictBatch(t *testing.T) {
	codes := make([]string, 6001)
	for i := range codes {
		codes[i] = fmt.Sprintf("%06d.SZ", i)
	}
	for _, mode := range []string{"ok", "duplicate", "missing", "more", "bad"} {
		calls := 0
		partial, e := fetchBatch(codes, func(_ string, p params, fields string) (table, error) {
			calls++
			v := table{Fields: strings.Split(fields, ",")}
			for _, c := range strings.Split(p["ts_code"], ",") {
				r := make([]any, len(v.Fields))
				r[0] = c
				v.Items = append(v.Items, r)
			}
			if calls == 2 {
				switch mode {
				case "duplicate":
					v.Items[1] = v.Items[0]
				case "missing":
					v.Items = v.Items[1:]
				case "more":
					v.Has_more = true
				case "bad":
					v.Items[0] = nil
				}
			}
			return v, nil
		})
		if mode == "more" && (!partial.Has_more || len(partial.Items) != len(codes)) {
			t.Fatal("lost returned codes on a truncated page")
		}
		if calls != 2 || (mode == "ok") != (e == nil) {
			t.Fatal(mode, calls, e)
		}
	}
}
func TestFeedOperationalFields(t *testing.T) {
	q := quoteFeed{changed: make(chan struct{}), trial: 1}
	q.finish(sampleFrame("10:00:00", 1), nil, obj{"phase": "盘中", "indexError": "missing", "stockMs": 31}, time.Second)
	status, _ := q.status()
	stats := q.stats()
	if status["version"] != stats["version"] || status["indexError"] != "missing" || status["coverage"] == nil || stats["pace"] != "conservative" {
		t.Fatal(status, stats)
	}
	for _, k := range []string{"pace", "stockMs", "publishedMs", "periodMs", "totalMs", "serverMs"} {
		if status[k] != nil || stats[k] == nil {
			t.Fatal(k, status, stats)
		}
	}
}

func TestVersionNotification(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(versions))
	defer s.Close()
	c := &http.Client{Timeout: 3 * time.Second}
	r, e := c.Get(s.URL)
	if e != nil {
		t.Fatal(e)
	}
	defer r.Body.Close()
	in := bufio.NewReader(r.Body)
	read := func() obj {
		l, e := in.ReadString('\n')
		if e != nil {
			t.Fatal(e)
		}
		in.ReadString('\n')
		var v obj
		if e = json.Unmarshal([]byte(strings.TrimPrefix(l, "data: ")), &v); e != nil {
			t.Fatal(e)
		}
		return v
	}
	v := read()
	stream.mu.Lock()
	stream.notify()
	stream.mu.Unlock()
	if n := read(); n["version"] != v["version"] || n["rows"] != nil {
		t.Fatal(n)
	}
}
func TestRealBoardComparison(t *testing.T) {
	if os.Getenv("OBSERVE_CONFIG") == "" {
		t.Skip("real data")
	}
	if e := configure(os.Getenv("OBSERVE_CONFIG")); e != nil {
		t.Fatal(e)
	}
	dir = "../output/data"
	defer func() { dir = "" }()
	dates := []string{"20261211", "20261210", "20261209"}
	for _, group := range []string{"industry", "concept"} {
		p := url.Values{"view": {"boards"}, "group": {group}, "until": {"11:00"}}
		v, e := workQuery(dates, dates[0], p)
		if e != nil {
			t.Fatal(e)
		}
		rows := v["rows"].([]obj)
		if v["compareFrom"] != "10:45:00" || len(rows) < 100 {
			t.Fatal("reference", v["compareFrom"], len(rows))
		}
		t.Log(group, len(rows), v["compareFrom"])
		for _, r := range rows {
			q := r["quote"].(obj)
			if q["mainNet"] != nil || q["mainPct"] != nil {
				t.Fatal("flow leak")
			}
			if r["code"] != "BK1033" {
				continue
			}
			m, e := workQuery(dates, dates[0], url.Values{"view": {"members"}, "board": {"BK1033.DC"}, "until": {"11:00"}})
			if e != nil {
				t.Fatal(e)
			}
			members := m["packet"].(obj)["data"].(obj)["rows"].([]obj)
			var vals []float64
			total, delta := 0., 0.
			for _, x := range members {
				vals = append(vals, num(x["change_pct"]))
				total += num(x["amount"])
				delta += num(x["deltaAmount"])
			}
			slices.Sort(vals)
			n := len(vals)
			t.Log("battery", string(toJSON(q)))
			if round((vals[n/2]+vals[(n-1)/2])/2, 4) != q["memberMedianPct"] || round(total, 2) != q["amount"] || round(delta, 2) != q["deltaAmount"] {
				t.Fatal("membership reconciliation", total, delta)
			}
		}
	}
}

func TestDirectClosedQuotes(t *testing.T) {
	if os.Getenv("QUOTE_PROBE") == "" {
		t.Skip("real feed")
	}
	if e := configure(os.Getenv("OBSERVE_CONFIG")); e != nil {
		t.Fatal(e)
	}
	dir = "../output/data"
	defer func() { dir = "" }()
	days, e := calendar()
	if e != nil {
		t.Fatal(e)
	}
	s := session(days)
	if s["phase"] == "盘中" {
		t.Skip("during the session use existing producer")
	}
	q := quoteFeed{changed: make(chan struct{})}
	var first *frame
	var published uint64
	for i := 0; i < 3; i++ {
		meta := obj{"phase": s["phase"]}
		st := time.Now()
		f, e := q.collect(days[0], days[1], str(s["phase"]), meta)
		if e != nil {
			t.Fatal(e)
		}
		q.finish(f, nil, meta, time.Since(st))
		if first == nil {
			first, _ = q.read("")
			published = q.version
		}
		t.Logf("cycle=%d rows=%d/%d status=%s", i, len(f.rows), f.total, toJSON(meta))
	}
	if q.version != published || len(q.tape) != 1 {
		t.Fatal("changed closed tape", q.version)
	}
	before := netCalls.Load()
	for range 160 {
		if f, e := q.read(""); e != nil || f != first {
			t.Fatal("not shared")
		}
	}
	bar := first.dayBar("300750.SZ")
	t.Logf("shared unadjusted bar %s", toJSON(bar))
	if bar == nil || (bar["tradeTime"] != first.depth["300750.SZ"].Time && bar["observedThrough"] != first.depth["300750.SZ"].Time) || bar["final"] != false || bar["asof"] != first.at || netCalls.Load() != before {
		t.Fatal("shared raw bar")
	}
	if first.date == "20261211" && (bar["volumeShares"] != 55160311. || bar["amountYuan"] != 11233335270.52 || bar["close"] != 206.34 || bar["totalShares"] != 4627249686. || bar["floatShares"] != 4260617083. || bar["shareSource"] != "stk_premarket" || bar["limitSource"] != "stk_limit" || bar["premarketBandsMatch"] != nil) {
		t.Fatal("source unit mismatch", bar)
	}
	t.Log("readers=160 extra external", netCalls.Load()-before)
	if first.date == "20261211" {
		ipo, ty := first.dayBar("920113.BJ"), first.dayBar("920023.BJ")
		level := first.depth["920023.BJ"]
		if ipo["referenceKind"] != "listingDay" || ipo["referencePrice"] != 32.52 || ipo["preClose"] != nil || ipo["upLimit"] != nil || ty["volumeShares"] != 16844193. || ty["amountYuan"] != 9114350.20 || level.Trades == 0.0 || level.RawTrades == 0.0 && level.Trades != nil {
			t.Fatal("first day or trade count", ipo, ty, level)
		}
		t.Logf("listing %s Tianye %s L1 %s", toJSON(ipo), toJSON(ty), toJSON(level))
		rows, _, e := observedDaily(first.date)
		if e != nil {
			t.Fatal(e)
		}
		raw := map[string][]any{}
		for _, r := range rows.Items {
			raw[str(r[0])] = r
		}
		var refDiff, closeDiff, volDiff, amountDiff, ohlcDiff int
		for _, q := range first.rows {
			r := raw[q.Code]
			if r == nil {
				t.Fatal("quote outside daily", q.Code)
			}
			if q.Prev != num(r[6]) {
				refDiff++
			}
			if q.Close != num(r[5]) {
				closeDiff++
			}
			if q.Open != num(r[2]) || q.High != num(r[3]) || q.Low != num(r[4]) {
				ohlcDiff++
			}
			if math.Abs(q.Vol*100-num(r[8])*100) > 0.51 {
				volDiff++
				if volDiff < 5 {
					t.Logf("source volume difference %s rt_k shares=%.0f yuan=%.2f daily shares=%.0f yuan=%.2f", q.Code, q.Vol*100, q.Amount, num(r[8])*100, num(r[9])*1000)
				}
			}
			if math.Abs(q.Amount-num(r[9])*1000) > 0.051 {
				amountDiff++
				if amountDiff < 5 {
					t.Logf("source amount difference %s rt_k=%.2f daily=%.2f", q.Code, q.Amount, num(r[9])*1000)
				}
			}
		}
		t.Logf("rt_k vs daily n=%d different references=%d OHL=%d closes=%d volumes=%d amounts=%d", len(raw), refDiff, ohlcDiff, closeDiff, volDiff, amountDiff)
	}
	if len(q.tape) != 1 || q.tape[0]["median"] != first.stats["median"] || netCalls.Load() != before {
		t.Fatal("observed tape")
	}
	sw, e := swNow(days[0])
	if e != nil {
		t.Fatal(e)
	}
	t.Log("SW", len(sw), sw[0]["time"])
}
