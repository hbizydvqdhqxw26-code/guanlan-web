package main

import (
	"net/url"
	"os"
	"testing"
	"time"
)

func TestFeedback(t *testing.T) {
	p := poolSet{Rows: map[string][]poolRow{"zt": {{C: "000002", Lbc: 3}, {C: "000006", Lbc: 1}}, "dt": {{C: "000001"}}}}
	attachPrior(&p, []poolRow{{C: "000001", Lbc: 1}, {C: "000002", Lbc: 2}, {C: "000003", Lbc: 1}, {C: "000004", Lbc: 4}, {C: "000005", Lbc: 3}}, map[string]float64{"000001.SZ": -10, "000002.SZ": 10, "000003.SZ": 0, "000005.SZ": -2})
	s := poolSummary("20261210", p)
	r := s["rungs"].([]obj)
	if len(r) != 5 || r[3]["avg"] != -5.0 || r[3]["broken"] != true || r[3]["rate"] != 0.0 || r[2]["rate"] != 100.0 || r[0]["rate"] != 0.0 || s["promotion"] != 20.0 || s["premiumBase"] != 4 || s["yztCount"] != 5 || len(s["excluded"].([]obj)) != 1 || s["premium"] != -0.5 {
		t.Fatal(s)
	}
	out := s["outcomes"].(map[string]int)
	if out["flat"] != 1 || out["green"] != 1 || out["limitDown"] != 1 || out["advanced"] != 1 || out["red"] != 0 {
		t.Fatal(out)
	}
	delete(p.Rows, "zt")
	s = poolSummary("20261210", p)
	if s["outcomes"] != nil || s["promotion"] != nil || s["premium"] != -0.5 {
		t.Fatal(s)
	}
}
func TestPulseBounds(t *testing.T) {
	for _, c := range []struct {
		time, day, phase, until string
		open                    bool
	}{
		{"2026-12-12 10:00:00", "20261211", "休市", "15:00", false},
		{"2026-12-11 09:29:59", "20261210", "盘前", "15:00", true},
		{"2026-12-11 09:30:00", "20261211", "盘中", "09:30", true},
		{"2026-12-11 11:00:00", "20261211", "盘中", "11:00", true},
		{"2026-12-11 12:25:00", "20261211", "午休", "11:30", true},
		{"2026-12-11 15:00:01", "20261211", "已收盘", "15:00", true},
	} {
		at, _ := time.ParseInLocation(time.DateTime, c.time, sh)
		at = at.UTC()
		if sessionPhase(at, c.day, c.open) != c.phase || cutoff(c.day, at) != c.until || c.open && sessionDate(at) != c.day {
			t.Error(c)
		}
	}
	for _, step := range []int{1, 5, 15} {
		for _, end := range []string{"09:30", "11:00", "11:30", "13:15", "15:00"} {
			keys := sessionKeys(step, end)
			n := batchSize(len(keys))
			if n > 1000 || n*len(keys) >= 8000 || keys[len(keys)-1] != end {
				t.Error(step, keys, n)
			}
		}
	}
	if validEnd("11:15", "11:00") || !validEnd("12:00", "15:00") || !validEnd("10:53", "11:30") || validEnd("09:29", "15:00") || len(sessionKeys(15, "15:00")) != 17 || len(sessionKeys(1, "11:00")) != 91 {
		t.Error("错误的回放时点")
	}
	f := &frame{date: "20261211"}
	series := table{Items: [][]any{{"000001.SH", "2026-12-11 09:30:00", nil, nil, nil, 1., nil, 200.}, {"000001.SH", "2026-12-11 09:32:00", nil, nil, nil, 2., nil, 100.}}}
	series = minuteFixtureTable(f.date, series)
	r, e := indexPoints(series, "000001.SH", f.date)
	if e != nil || r["09:30"]["amount"] != 200.0 || r["09:32"]["amount"] != nil || pairAmount(r["09:30"], nil) != nil {
		t.Fatal(r, e)
	}
	if _, e = indexPoints(series, "000001.SH", "20261210"); e == nil {
		t.Fatal("cross day")
	}
}
func TestObservationData(t *testing.T) {
	if os.Getenv("OBSERVE_CONFIG") == "" {
		t.Skip("local Tushare preflight")
	}
	if e := configure(os.Getenv("OBSERVE_CONFIG")); e != nil {
		t.Fatal(e)
	}
	dir = "../output/data"
	defer func() { dir = "" }()
	for _, d := range []string{"20261211", "20261209", "20261204", "20261208", "live"} {
		p := url.Values{"date": {d}}
		if d == "live" {
			// Publish one real source frame, then exercise read-only consumers.
			days, e := calendar()
			if e != nil {
				t.Fatal(e)
			}
			meta := obj{"phase": session(days)["phase"]}
			f, e := stream.collect(days[0], days[1], str(meta["phase"]), meta)
			if e != nil {
				t.Fatal(e)
			}
			stream.finish(f, nil, meta, time.Second)
			p = url.Values{"mode": {"live"}}
		}
		for _, k := range []string{"observe", "cycle", "pulse"} {
			v, e := query(k, p)
			if e != nil {
				t.Errorf("%s %s %v", k, d, e)
				continue
			}
			a := v.(obj)
			if k == "observe" {
				s := a["emotion"].(obj)
				t.Log(d, a["date"], a["market"].(obj)["total"], a["start"], a["end"], a["limitCoverage"], s["ztCount"], s["zbCount"], s["dtCount"], s["advanced"], s["premium"], s["outcomes"])
			} else if k == "cycle" {
				row := a["rows"].([]obj)[0]
				t.Log(d, row["index"], row["median"], row["amountChange"], a["positions"].(obj)["red"])
			} else {
				x, _ := a["last"].(obj)
				t.Log(d, a["breadth"], a["pools"], x["time"], x["today"], x["yesterday"], x["change"], x["indexPct"])
				if d != "live" && (x["time"] != "15:00" || x["change"] == nil) {
					t.Errorf("minute coverage %s", d)
				}
			}
		}
	}
}

func TestMorningRebuild(t *testing.T) {
	if os.Getenv("OBSERVE_CONFIG") == "" {
		t.Skip("real Tushare")
	}
	if e := configure(os.Getenv("OBSERVE_CONFIG")); e != nil {
		t.Fatal(e)
	}
	dir = "../output/data"
	defer func() { dir = "" }()
	dates, e := calendar()
	if e != nil {
		t.Fatal(e)
	}
	for _, d := range []string{"20261211", "20261209", "20261204", "20261208"} {
		for _, end := range []string{"11:00", "15:00"} {
			if d != "20261211" && end == "11:00" {
				continue
			}
			st := time.Now()
			count := netCalls.Load()
			var res processResult
			for n := 0; n < 3; n++ {
				res, e = rebuild(d, previousDay(dates, d), end, 15)
				if e == nil {
					break
				}
				t.Log(d, end, e)
				time.Sleep(21 * time.Second)
			}
			if e != nil {
				t.Error(e)
				continue
			}
			last := res.Rows[len(res.Rows)-1]
			t.Log(d, end, res.Requested, res.Returned, res.BarCount, len(res.Rows), netCalls.Load()-count, time.Since(st), last["time"], last["total"], last["up"], last["down"], last["median"], last["atUp"], last["offHigh"], last["atDown"], last["premium"])
			if last["time"] != end || numeric(last["total"]) < 5000 {
				t.Error("wrong endpoint")
			}
			if d == "20261211" && end == "11:00" && (numeric(last["up"]) != 1332 || numeric(last["down"]) != 4049 || numeric(last["touched"]) != 56) {
				t.Error("11:00 independent reference mismatch")
			}
		}
	}
}

func TestReplayCutoff(t *testing.T) {
	if os.Getenv("OBSERVE_CONFIG") == "" {
		t.Skip("real Tushare")
	}
	if e := configure(os.Getenv("OBSERVE_CONFIG")); e != nil {
		t.Fatal(e)
	}
	dir = "../output/data"
	defer func() { dir = "" }()
	p := url.Values{"date": {"20261211"}, "until": {"11:00"}}
	for _, route := range []string{"observe", "pulse", "cycle", "market", "indices", "sentiment", "minute"} {
		if route == "minute" {
			p.Set("code", "000001.SZ")
		}
		data, e := query(route, p)
		if e != nil {
			t.Fatal(route, e)
		}
		x := data.(obj)
		if x["cutoff"] != "11:00" {
			t.Fatal(route, x["cutoff"])
		}
		switch route {
		case "observe":
			m := x["market"].(obj)
			s := x["emotion"].(obj)
			t.Log(m["up"], m["down"], m["flat"], m["median"], m["amount"], s["ztCount"], s["zbCount"], s["dtCount"], s["premium"])
			if numeric(m["up"]) != 1332 || numeric(m["down"]) != 4049 || m["median"] != -1.18 || numeric(s["ztCount"]) != 37 || numeric(s["zbCount"]) != 19 || s["timing"] != nil || s["seal"] != nil {
				t.Error("cutoff mismatch")
			}
		case "indices":
			for i, item := range x["rows"].([]obj) {
				t.Log(item["code"], item["pct"])
				if i == 0 && item["pct"] == nil {
					t.Error("no SH index")
				}
				if bars, ok := item["bars"].([]obj); ok {
					for _, b := range bars {
						if str(b["date"]) >= "20261211" {
							t.Fatal("future close")
						}
					}
				}
			}
		case "cycle":
			r := x["rows"].([]obj)[0]
			if r["delta"] != nil || r["amountChange"] != nil || len(x["positions"].(obj)) != 0 {
				t.Error("compared partial and full day")
			}
		case "pulse", "minute":
			rows := x["rows"].([]obj)
			last := rows[len(rows)-1]
			t.Log(route, len(rows), last["time"], last["indexPct"], last["today"], last["yesterday"], last["change"])
			if last["time"] != "11:00" || len(rows) != 91 {
				t.Error("incorrect minute grid")
			}
			if route == "pulse" && (last["today"] == nil || last["yesterday"] == nil || numeric(last["up"]) != 1332) {
				t.Error("missing morning data")
			}
		}
	}
}
