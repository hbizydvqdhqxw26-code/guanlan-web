package main

import (
	"maps"
	"os"
	"testing"
	"time"
)

func TestMembershipPages(t *testing.T) {
	if os.Getenv("CHECK_SETS") == "" {
		t.Skip("published board sample")
	}
	if e := configure(os.Getenv("OBSERVE_CONFIG")); e != nil {
		t.Fatal(e)
	}
	dir = "../output/data"
	defer func() { dir = "" }()
	for _, day := range []string{"20261210", "20261207"} {
		start := time.Now()
		before := netCalls.Load()
		sets, e := memberSets(day)
		if e != nil {
			t.Fatal(e)
		}
		n := 0
		for _, cs := range sets {
			n += len(cs)
		}
		t.Log(day, len(sets), n, netCalls.Load()-before, time.Since(start))
		for _, code := range []string{"BK1033.DC", "BK1244.DC"} {
			one, e := boardMembers(day, code)
			if e != nil || len(one) == 0 || !maps.Equal(one, sets[code]) {
				t.Fatal(day, code, e, len(one), len(sets[code]))
			}
			t.Log(day, code, len(one))
		}
	}
}

func TestMembershipOrder(t *testing.T) {
	if os.Getenv("CHECK_SETS") == "" {
		t.Skip()
	}
	if e := configure(os.Getenv("OBSERVE_CONFIG")); e != nil {
		t.Fatal(e)
	}
	for _, off := range []string{"0", "8000", "96000", "100000"} {
		v, e := request("dc_member", params{"trade_date": "20261210", "offset": off, "limit": "8000"}, "trade_date,ts_code,con_code")
		if e != nil {
			t.Fatal(e)
		}
		incr, decr := 0, 0
		prev := ""
		boards := map[string]bool{}
		for _, row := range v.Items {
			b := str(row[1])
			boards[b] = true
			if prev < b {
				incr++
			}
			if prev > b {
				decr++
			}
			prev = b
		}
		t.Log(off, len(v.Items), v.Has_more, len(boards), incr, decr, v.Items[0], v.Items[len(v.Items)-1])
	}
}
