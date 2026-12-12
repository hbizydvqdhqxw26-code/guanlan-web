package main

import (
	"fmt"
	"math"
	"os"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestP0Cross(t *testing.T) {
	if os.Getenv("P0_CROSS") == "" {
		t.Skip("P0_CROSS")
	}
	if e := configure(os.Getenv("OBSERVE_CONFIG")); e != nil {
		t.Fatal(e)
	}
	dir = "../output/data"
	defer func() { dir = "" }()
	cat, e := catalog()
	if e != nil {
		t.Fatal(e)
	}
	get := func(api, day, fields string) [][]any {
		p := params{"trade_date": day}
		if day == "" {
			p = params{}
		}
		if api == "stock_basic" {
			p = params{"list_status": "D"}
		}
		v, e := ts(api, p, fields, 0)
		if e != nil {
			t.Log(api, day, e)
			return nil
		}
		return v.Items
	}
	del := get("stock_basic", "", "ts_code,list_date,delist_date")
	mapping := get("bse_mapping", "", "o_code,n_code")
	for _, day := range strings.Split(os.Getenv("P0_CROSS"), ",") {
		s := time.Now()
		m := map[string]bool{}
		for c, x := range cat.Names {
			if x.Listed <= day {
				m[c] = true
			}
		}
		for _, x := range del {
			if aShare(str(x[0])) && str(x[1]) <= day && str(x[2]) > day {
				m[str(x[0])] = true
			}
		}
		for _, r := range get("suspend_d", day, "ts_code,trade_date,suspend_timing,suspend_type") {
			if str(r[2]) == "" && r[3] == "S" {
				delete(m, str(r[0]))
			}
		}
		b := map[string][]any{}
		for _, r := range get("stk_limit", day, "ts_code,trade_date,pre_close,up_limit,down_limit") {
			b[str(r[0])] = r
		}
		d := map[string][]any{}
		for _, r := range get("daily", day, dailyFields) {
			d[str(r[0])] = r
		}
		add := 0
		for _, pair := range mapping {
			a, c := str(pair[0]), str(pair[1])
			if m[c] && !m[a] && b[c] == nil && b[a] != nil {
				delete(m, c)
				m[a] = true
				add++
			}
		}
		var missing, extra, noBand, before []string
		for c := range m {
			if d[c] == nil {
				missing = append(missing, c)
			}
			if b[c] == nil {
				noBand = append(noBand, c)
			}
		}
		for c := range d {
			if !m[c] {
				extra = append(extra, c)
			}
		}
		t.Log(day, "listed minus suspended", len(m), "mapped", add, "daily", len(d), "missing", len(missing), missing[:min(5, len(missing))], "extra", len(extra), extra[:min(5, len(extra))], "no band", len(noBand), noBand[:min(5, len(noBand))], time.Since(s))
		if day != "20261211" && day != "20260807" {
			continue
		}
		for _, r := range get("bak_basic", day, "ts_code,trade_date,name,list_date") {
			c := str(r[0])
			if !m[c] {
				before = append(before, fmt.Sprint(r))
			}
		}
		t.Log("bak extra", len(before), before[:min(12, len(before))])
		if day != "20261211" {
			continue
		}
		var pb, dc int
		for _, r := range get("stk_premarket", day, "ts_code,trade_date,total_share,float_share,pre_close,up_limit,down_limit") {
			c := str(r[0])
			if x := b[c]; x != nil && fmt.Sprint(r[5:]) != fmt.Sprint(x[3:]) {
				if pb < 3 {
					t.Log("limit mismatch", r, x, d[c])
				}
				pb++
			}
			if x := d[c]; x != nil && math.Abs(num(r[4])-num(x[6])) > 0.001 {
				if dc < 3 {
					t.Log("ref mismatch", r, b[c], x)
				}
				dc++
			}
		}
		t.Log("price differences", pb, dc)
		st := map[string]bool{}
		for _, r := range get("stock_st", day, "ts_code,trade_date") {
			st[str(r[0])] = true
		}
		pool, _ := limitList(day)
		var cause []string
		n := 0
		for c, r := range d {
			if st[c] || b[c] == nil {
				continue
			}
			x := b[c]
			k := ""
			if num(x[3]) > num(x[4]) && num(x[4]) > 0 {
				switch {
				case x[3] == r[5]:
					k = "zt"
				case x[4] == r[5]:
					k = "dt"
				case x[3] == r[3]:
					k = "zb"
				}
			}
			if k != "" {
				n++
				if !slices.ContainsFunc(pool[k], func(a poolRow) bool { return full(a.C) == c }) {
					cause = append(cause, c+k)
				}
			}
		}
		t.Log("pool diff", len(pool["zt"]), len(pool["zb"]), len(pool["dt"]), n, cause)
	}
}

// Resolve the sole volume/amount discrepancy observed on the closed Dec 11 snapshot.
// Diagnostic only, never a production input.
func TestP0VolumeDifference(t *testing.T) {
	if os.Getenv("P0_CROSS") == "" {
		t.Skip("explicit source investigation")
	}
	if e := configure(os.Getenv("OBSERVE_CONFIG")); e != nil {
		t.Fatal(e)
	}
	const code = "920475.BJ"
	v, e := request("block_trade", params{"ts_code": code, "trade_date": "20261211"}, "ts_code,trade_date,price,vol,amount")
	if e != nil {
		t.Fatal(e)
	}
	t.Log("block_trade", v.Fields, v.Items)
	m, e := request("stk_mins", params{"ts_code": code, "freq": "1min", "start_date": "2026-12-11 09:00:00", "end_date": "2026-12-11 18:00:00"}, "ts_code,trade_time,vol,amount")
	if e != nil {
		t.Fatal(e)
	}
	shares, amount := 0., 0.
	regularShares, regularAmount := 0., 0.
	var end string
	for _, x := range m.Items {
		if str(x[1]) <= "2026-12-11 15:00:00" {
			regularShares += num(x[2])
			regularAmount += num(x[3])
		} else if num(x[2]) > 0 {
			t.Log("after 15:00", x)
		}
		end = max(end, str(x[1]))
		shares += num(x[2])
		amount += num(x[3])
	}
	t.Logf("through 15:00 shares=%.0f yuan=%.2f", regularShares, regularAmount)
	t.Logf("stk_mins %s bars=%d end=%s shares=%.0f yuan=%.2f", code, len(m.Items), end, shares, amount)
}
