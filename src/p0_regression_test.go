package main

import (
	"fmt"
	"net/url"
	"os"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestP0CoverageGate(t *testing.T) {
	const day = "20261211"
	at := time.Date(2026, 12, 11, 11, 0, 0, 0, sh)
	u := universe{day: day, listed: map[string]bool{}, suspended: map[string]bool{}}
	rt, d := table{}, table{}
	for i := 0; i < 5583; i++ {
		c := fmt.Sprintf("%06d.SZ", i)
		u.listed[c] = true
		rt.Items = append(rt.Items, []any{c, c, "2026-12-11 11:00:00", 10., 10., 11., 9., 10., 10000., 100000., 120., 9.99, 200., 10.01, 300.})
		d.Items = append(d.Items, []any{c, day, 10., 11., 9., 10., 10., 0., 100., 100.})
	}
	if e := u.check(rt, "盘中", at).err(); e != nil {
		t.Fatal(e)
	}
	q := quoteFeed{changed: make(chan struct{})}
	q.finish(sampleFrame("11:00:00", 1), nil, obj{"phase": "盘中"}, time.Second)
	for _, fault := range []string{"null", "invalid-high", "nil-open", "stale", "other-day", "future", "lunch", "missing", "duplicate", "wrong-code", "zero-volume", "invalid-prev", "truncated"} {
		v := table{}
		phase := "盘中"
		ts := at
		for i, r := range rt.Items {
			x := slices.Clone(r)
			if i > 0 {
				switch fault {
				case "null":
					x[7] = nil
				case "invalid-high":
					x[5] = 8.
				case "nil-open":
					x[4] = nil
				case "stale":
					x[2] = "2026-12-11 09:31:00"
				case "other-day":
					x[2] = "2026-12-10 15:00:00"
				case "future":
					x[2] = "2026-12-11 11:00:01"
				case "missing":
					if i == 47 {
						continue
					}
				case "duplicate":
					if i == 47 {
						x[0] = rt.Items[0][0]
					}
				case "wrong-code":
					if i == 47 {
						x[0] = "999999.SH"
					}
				case "zero-volume":
					x[8] = 0.
				case "invalid-prev":
					x[3] = 0.
				case "truncated":
					v.Has_more = true
				}
			}
			if fault == "lunch" {
				phase = "午休"
				ts = at.Add(30 * time.Minute)
				x[2] = "2026-12-11 11:30:00"
				if i == 0 {
					x[2] = "2026-12-11 11:45:00"
				}
			}
			v.Items = append(v.Items, x)
		}
		cv := u.check(v, phase, ts)
		if fault == "stale" {
			// Same-session stock observations do not expire by age.
			if cv.Valid != len(rt.Items) || cv.BadTime != 0 || !sourceClock(day, str(v.Items[1][2]), phase, ts) {
				t.Fatal("price coverage or source freshness", cv)
			}
			continue
		}
		if fault == "invalid-prev" {
			if cv.Valid != 5583 || cv.Comparable != 1 || cv.State == "complete" {
				t.Fatal("bar or percentage coverage", cv)
			}
			parsed, e := parseFrame(&u, v, ts.Format(time.DateTime))
			if e != nil || len(parsed.rows) != 5583 || summarize(parsed.rows)["flat"] != 1 {
				t.Fatal("unknown change counted as flat", e)
			}
			t.Logf("without reference: %d bars, %d comparable", cv.Valid, cv.Comparable)
			continue
		}
		if fault == "nil-open" && (cv.Valid != 5583 || cv.Comparable != 5583) {
			t.Fatal("missing open invalidated close", cv)
		}
		if cv.err() == nil {
			t.Fatal("accepted", fault)
		}
		q.finish(nil, cv.err(), obj{"phase": phase, "attemptCoverage": cv}, time.Second)
		s, _ := q.status()
		if q.version != 1 || s["error"] == nil || s["stale"] != true || s["end"] != "11:00:00" || s["lastSourceAgeMs"] != nil || q.stats()["lastSourceAgeMs"] == nil {
			t.Fatal(fault, s)
		}
		t.Logf("%s retained v%d stale=%v %v", fault, q.version, s["stale"], cv.err())
	}
	for _, n := range []int{1999, 2000, 5582, 5583} {
		c := u.check(table{Items: d.Items[:n]}, "", at)
		if (c.err() == nil) != (n == 5583) {
			t.Fatal(n, c)
		}
	}
	d.Items[1][7] = 1.
	if x := u.check(d, "", at); x.Invalid != 0 || x.err() != nil || x.Comparable != x.Valid {
		t.Fatal(x)
	}
	d.Items[1][7] = 0.
	d.Items[1][0] = d.Items[0][0]
	if x := u.check(d, "", at); x.Duplicate != 1 || x.Missing != 1 || x.err() == nil {
		t.Fatal(x)
	}
	// A zero explicitly reported by the provider differs from missing volume.
	u.suspended["000001.SZ"] = true
	for _, i := range []int{1, 2} {
		for _, j := range []int{4, 5, 6, 7, 8, 9, 10} {
			rt.Items[i][j] = 0.
		}
	}
	x := u.check(rt, "盘中", at)
	if x.err() == nil || x.Invalid != 1 || x.Suspended != 1 || x.Valid != 5581 {
		t.Fatal(x)
	}
	rt.Items[2][9] = nil
	if u.check(rt, "盘中", at).err() == nil {
		t.Fatal("unknown filled with zero")
	}
	rt.Items[2] = slices.Clone(rt.Items[3])
	rt.Items[2][0] = "000002.SZ"
	rt.Items = append(rt.Items[:1], rt.Items[2:]...)
	if u.check(rt, "盘中", at).err() != nil {
		t.Fatal("legitimate suspension")
	}
	codes := []string{"000000.SZ", "000001.SZ"}
	read := func(string, params, string) (table, error) {
		return table{Fields: strings.Split(rtFields, ","), Items: rt.Items[:1]}, nil
	}
	if _, e := fetchBatch(codes, read, "000001.SZ"); e != nil {
		t.Fatal(e)
	}
	if _, e := fetchBatch(codes, read); e == nil {
		t.Fatal("unexplained absence accepted")
	}
	t.Logf("normal suspension and explicit zero %+v", x)
}
func TestP0SourceWindow(t *testing.T) {
	const c = "300750.SZ"
	q := quoteFeed{changed: make(chan struct{})}
	old := sampleFrame("11:00:00", 1)
	old.depth[c] = l1{Time: "2026-12-11 10:58:01"}
	q.finish(old, nil, obj{}, 0)
	next := sampleFrame("11:05:00", 6)
	next.depth[c] = l1{Time: "2026-12-11 10:59:01"}
	q.finish(next, nil, obj{}, 0)
	if next.base == nil {
		t.Fatal("frame reference absent")
	}
	set := map[string]bool{c: true}
	for _, tc := range []struct {
		seconds int
		amount  float64
		valid   bool
	}{{60, 600, false}, {299, 600, false}, {300, 600, true}, {360, 600, true}, {361, 600, true}, {300, 1, true}, {300, 0, true}, {-1, 600, false}} {
		a := next.sample.rows[c]
		baseAt, _ := time.Parse(time.TimeOnly, next.base.clock)
		next.sample.clock = baseAt.Add(time.Duration(tc.seconds) * time.Second).Format(time.TimeOnly)
		a.amount = tc.amount
		next.sample.rows[c] = a
		row := obj{}
		next.changes(c, row)
		priceOK, amountOK := next.sameWindow(set)
		if tc.valid && row["deltaSeconds"] != tc.seconds {
			t.Fatal(row)
		}
		if priceOK != tc.valid || amountOK != (tc.valid && a.amount >= next.base.rows[c].amount) || (row["deltaPct"] != nil) != tc.valid || (row["deltaRelative"] != nil) != tc.valid || (row["deltaAmount"] != nil) != (tc.valid && a.amount >= next.base.rows[c].amount) {
			t.Fatal(tc, row)
		}
		t.Log(tc.seconds, tc.amount, "stock", string(toJSON(row)), "board", priceOK, amountOK)
	}
	other := "000001.SZ"
	at, _ := time.ParseInLocation(time.DateTime, "2026-12-11 11:00:00", sh)
	u := universe{day: next.date, listed: map[string]bool{c: true, other: true}}
	var kept table
	cv := u.inspect(table{Items: [][]any{
		{c, c, "2026-12-11 10:59:00", 10., 10., 11., 9., 10., 100., 1000., nil, nil, nil, nil, nil},
		{other, other, "2026-12-11 11:00:00", 10., 10., 11., 9., 10., 100., 1000., nil, nil, nil, nil, nil},
	}}, "盘中", at, next, &kept)
	if cv.BadTime != 1 || cv.err() == nil || len(kept.Items) != 1 || kept.Items[0][0] != other {
		t.Fatal("stock rollback not isolated", cv, kept)
	}
}
func TestP0RealClose(t *testing.T) {
	if os.Getenv("OBSERVE_CONFIG") == "" {
		t.Skip("real Tushare")
	}
	if e := configure(os.Getenv("OBSERVE_CONFIG")); e != nil {
		t.Fatal(e)
	}
	oldDir := dir
	dir = "../output/data"
	oldMem := mem
	mem = map[string]*entry{}
	defer func() { dir = oldDir; mem = oldMem }()
	const day = "20261211"
	full, _, e := observedDaily(day)
	if e != nil {
		t.Fatal(e)
	}
	for _, n := range []int{1999, 2000, 5578, len(full.Items)} {
		mem = map[string]*entry{}
		memo("raw"+day, time.Minute, func() (table, error) { return table{Fields: full.Fields, Items: full.Items[:n]}, nil })
		status, ready := closing(day)
		d, e := dayFor(day)
		_, marketErr := query("market", url.Values{"date": {day}})
		_, deskErr := query("desk", url.Values{"date": {day}, "view": {"stocks"}})
		// Incomplete coverage must not certify the market or suppress usable rows.
		if ready != (n == 5579) || e != nil || marketErr != nil || deskErr != nil || len(d.Rows) != n || d.Summary["sampleOnly"] != (!ready) || d.Summary["coverage"].(coverage).Valid != n {
			t.Fatalf("%d %v %v %v %v", n, ready, e, marketErr, deskErr)
		}
		t.Logf("real n=%d verified=%t dayFor=%v market=%v desk=%v status=%s", n, ready, e, marketErr, deskErr, toJSON(status))
		if ready && (len(d.Rows) != 5579 || num(d.Summary["median"]) != 0.17) {
			t.Fatal("invalid market")
		}
	}
	// A partial secondary dataset must not invalidate an independently verified close.
	mem = map[string]*entry{}
	memo("dailyBasic:"+day, time.Minute, func() (table, error) {
		return table{Items: [][]any{{"300750.SZ", day, 1., nil, nil, nil, 100., 80.}}}, nil
	})
	memo("fundRows"+day, time.Minute, func() (map[string]obj, error) { return map[string]obj{}, nil })
	memo("limits"+day, time.Minute, func() (map[string][]poolRow, error) { return map[string][]poolRow{"zt": {}, "zb": {}, "dt": {}}, nil })
	status, ready := closing(day)
	t.Logf("secondary gaps ready=%t status=%s", ready, toJSON(status))
	if !ready || status["moneyflow"] != nil || status["pools"] != nil {
		t.Fatal(status)
	}
	d, err := dayFor(day)
	funds, fe := flow(day, "in")
	if err != nil || fe != nil || funds["status"].(obj)["state"] != "partial" || d.Summary["dailyBasic"].(obj)["state"] != "partial" || sentimentSummary(day)["ztCount"] != 0 {
		t.Fatal(status)
	}
}
