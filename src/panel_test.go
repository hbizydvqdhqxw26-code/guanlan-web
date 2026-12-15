package main

import (
	"bytes"
	"net/url"
	"os"
	"testing"
	"time"
)

func TestPanelBreadth(t *testing.T) {
	v := splitBreadth([]quote{{Code: "600000.SH", Pct: 5}, {Code: "000001.SZ", Pct: 0}, {Code: "300001.SZ", Pct: -5.01}, {Code: "920000.BJ", Pct: 5.01}, {Code: "688001.SH", Pct: -5}})
	list := v["markets"].([]obj)
	if len(list) != 4 || list[0]["share"] != 50.0 || v["bigUp"] != 1 || v["bigDown"] != 1 {
		t.Fatal(v)
	}
}

func TestPanelMetricsBoundaries(t *testing.T) {
	c := obj{"date": "20261211", "previous": "20261210", "rows": []obj{{"date": "20261211", "up": 0, "total": 11, "traded": 11, "seal": 82.0, "atLimitPct": 76.0}, {"date": "20261210", "up": 1, "total": 11, "traded": 11, "down": 10, "seal": 80.0}}}
	get := func(id string) obj {
		for _, m := range panelMetrics(c)["metrics"].([]obj) {
			if m["id"] == id {
				return m
			}
		}
		t.Fatal(id)
		return nil
	}
	if m := get("up_count"); m["value"] != 0 || m["delta"] != -1.0 {
		t.Fatal(m)
	}
	if m := get("down_count"); m["value"] != nil || m["delta"] != nil {
		t.Fatal(m)
	}
	c["estimated"] = true
	if m := get("seal_rate"); m["value"] != 76.0 || m["delta"] != nil || m["position"] != nil || m["prev_status"] != "ok" || m["prev_value"] != 80. {
		t.Fatal(m)
	}
	if s := sentimentDetails(obj{"zt": []obj{{"opens": 0}}}, true); s["sealStructure"] != nil || s["firstSealBuckets"] != nil {
		t.Fatal(s)
	}
}

func TestMarketPanelsReplay(t *testing.T) {
	if os.Getenv("OBSERVE_CONFIG") == "" {
		t.Skip("real Tushare")
	}
	if err := configure(os.Getenv("OBSERVE_CONFIG")); err != nil {
		t.Fatal(err)
	}
	before := dir
	dir = "../output/data"
	defer func() { dir = before }()
	for _, route := range []string{"observe", "cycle", "trend", "pulse"} {
		p := url.Values{"date": {"20261211"}, "until": {"11:00"}, "panels": {"1"}}
		raw, e := query(route, p)
		if e != nil {
			t.Fatal(route, e)
		}
		r := raw.(obj)
		if r["date"] != "20261211" || r["cutoff"] != "11:00" {
			t.Fatalf("%s wrong cutoff", route)
		}
		switch route {
		case "observe":
			if r["estimated"] != true || r["structure"].(obj)["sealStructure"] != nil {
				t.Fatal("formal data in replay")
			}
			check := 0
			for _, x := range r["breadth"].(obj)["markets"].([]obj) {
				check += x["up"].(int)
			}
			if check != 1332 {
				t.Fatal("up", check)
			}
		case "cycle":
			for _, x := range r["metrics"].(obj)["metrics"].([]obj) {
				if x["id"] == "up_count" && x["prev_status"] != "ok" || x["delta"] != nil || x["position"] != nil {
					t.Fatal("partial compared with close", x)
				}
			}
			for i, x := range r["rows"].([]obj) {
				if i > 0 && str(x["date"]) >= "20261211" {
					t.Fatal("future daily row")
				}
			}
		case "trend":
			for i, x := range r["indices"].([]obj) {
				pts := x["points"].([]obj)
				if i == 0 && (len(pts) < 90 || pts[len(pts)-1]["time"] != "11:00" || pts[len(pts)-1]["pct"] == nil) {
					t.Fatal("incomplete Shanghai path")
				}
				for _, pt := range pts {
					if str(pt["time"]) > "11:00" {
						t.Fatal("future index point")
					}
				}
			}
			amt := r["amount"].(obj)
			if amt["last_time"] != "11:00" || amt["prev_total"] != nil || amt["diff_pct"] == nil {
				t.Fatal("turnover window")
			}
		case "pulse":
			rows := r["rows"].([]obj)
			if len(rows) != 7 || numeric(rows[6]["up"]) != 1332 || rows[6]["time"] != "11:00" || numeric(rows[6]["atUp"]) != 37 {
				t.Fatal("morning coverage", len(rows), rows[len(rows)-1])
			}
			for _, group := range []string{"atUp", "atDown", "offHigh", "touched", "priorMatched"} {
				list, err := query("observe", url.Values{"date": {"20261211"}, "until": {"11:00"}, "group": {group}})
				if err != nil || len(list.(obj)["rows"].([]obj)) != int(numeric(rows[6][group])) {
					t.Fatalf("%s: drill-down disagrees with 11:00 aggregate (%v)", group, err)
				}
			}
		}
	}
}

func TestPanelMinuteSourceParity(t *testing.T) {
	cfg := os.Getenv("OBSERVE_CONFIG")
	if cfg == "" {
		t.Skip("real Tushare")
	}
	if e := configure(cfg); e != nil {
		t.Fatal(e)
	}
	oldDir := dir
	defer func() { dir = oldDir }()
	dir = "../output/data"
	const day, prev = "20261211", "20261210"
	bands, e := priceBands(day)
	if e != nil {
		t.Fatal(e)
	}
	pool, e := limitList(prev)
	if e != nil {
		t.Fatal(e)
	}
	for _, tc := range []struct {
		end           string
		batches, bars int
	}{{"11:00", 6, 39081}, {"15:00", 14, 94911}} {
		start, calls, files := time.Now(), netCalls.Load(), reads.Load()
		// Bypass the calculated process and every live prefix. Recompute solely
		// from the raw window of stk_mins + morning prices + yesterday's pool.
		r, err := marketProcess(day, tc.end, observationStep, bands, pool["zt"])
		if err != nil {
			t.Fatal(err)
		}
		t.Logf("%s batches=%d bars=%d codes=%d/%d raw-cache=%d external=%d elapsed=%v", tc.end, r.Batches, r.BarCount, r.Returned, r.Requested, reads.Load()-files, netCalls.Load()-calls, time.Since(start))
		if r.BarCount != tc.bars || r.Batches != tc.batches || r.Returned != 5583 || r.Requested != 5583 {
			t.Fatal("raw window coverage")
		}
		saved, err := rebuild(day, prev, tc.end, observationStep)
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(toJSON(r), toJSON(saved)) {
			t.Fatalf("%s process differs from raw reconstruction", tc.end)
		}
		for _, row := range r.Rows {
			if str(row["time"]) > tc.end {
				t.Fatal("future quote", row["time"])
			}
		}
	}
}
