package main

import (
	"fmt"
	"os"
	"slices"
	"strings"
	"testing"
	"time"
)

// Opt-in direct probes. No raw frames or credentials are saved.
func TestQuoteSource(t *testing.T) {
	if os.Getenv("QUOTE_PROBE") == "" {
		t.Skip("direct market probes")
	}
	if e := configure(os.Getenv("OBSERVE_CONFIG")); e != nil {
		t.Fatal(e)
	}
	const fields = "ts_code,name,trade_time,pre_close,open,high,low,close,vol,amount,num,bid_price1,bid_volume1,ask_price1,ask_volume1"
	dir = t.TempDir()
	d, err := catalog()
	if err != nil {
		t.Fatal(err)
	}
	var codes []string
	for c := range d.Names {
		codes = append(codes, c)
	}
	slices.Sort(codes)
	day := os.Getenv("PROBE_DAY")
	if day == "" {
		day = "20261211"
	}
	base := time.Now()
	run := func(label, api string, p params, fields string) table {
		st := time.Now()
		v, e := request(api, p, fields)
		o := obj{"name": api, "test": label, "ms": time.Since(st).Milliseconds(), "elapsed": time.Since(base).Milliseconds(), "rows": len(v.Items), "fields": v.Fields, "more": v.Has_more}
		if e != nil {
			o["error"] = e.Error()
		} else if len(v.Items) > 0 {
			dates := map[string]int{}
			filled := map[string]int{}
			start, end := "23:59:59", ""
			for _, r := range v.Items {
				for i, k := range v.Fields {
					if r[i] != nil {
						filled[k]++
					}
					if k == "time" || k == "trade_time" {
						s := str(r[i])
						if len(s) == 19 {
							dates[s[:10]]++
							if s[:10] == iso(day) {
								start = min(start, s[11:])
								end = max(end, s[11:])
							}
						}
					}
				}
			}
			o["dated"], o["from"], o["to"], o["nonNull"], o["bytesJSON"] = dates, start, end, filled, len(toJSON(v))
			if len(v.Items) <= 3 {
				o["example"] = v.Items[:1]
			}
		}
		t.Log(string(toJSON(o)))
		return v
	}
	check := func(label string, vs ...table) {
		set := map[string]bool{}
		dups, extras := 0, 0
		var missing []string
		for _, v := range vs {
			for _, r := range v.Items {
				c := str(r[0])
				if set[c] {
					dups++
				}
				set[c] = true
				if _, ok := d.Names[c]; !ok {
					extras++
				}
			}
		}
		for _, c := range codes {
			if !set[c] {
				missing = append(missing, c)
			}
		}
		t.Logf("%s catalog=%d distinct=%d extras=%d duplicates=%d missing=%d %v", label, len(codes), len(set), extras, dups, len(missing), missing[:min(len(missing), 25)])
	}
	const all = "6*.SH,0*.SZ,3*.SZ,9*.BJ"
	check("wildcard", run("all", "rt_k", params{"ts_code": all}, fields))
	var split []table
	for _, s := range []string{"6*.SH", "0*.SZ,3*.SZ", "9*.BJ"} {
		split = append(split, run(s, "rt_k", params{"ts_code": s}, fields))
	}
	check("split", split...)
	for _, n := range []int{1, 1000, len(codes)} {
		run(fmt.Sprint("explicit-", n), "rt_k", params{"ts_code": strings.Join(codes[:n], ",")}, fields)
	}
	var mins []table
	for i := 0; i < len(codes); i += 1000 {
		mins = append(mins, run(fmt.Sprint("minute-", i), "rt_min", params{"ts_code": strings.Join(codes[i:min(i+1000, len(codes))], ","), "freq": "1MIN"}, ""))
	}
	check("minute", mins...)
	run("overflow", "rt_min", params{"ts_code": strings.Join(codes[:1001], ","), "freq": "1MIN"}, "")
	run("index", "rt_idx_k", params{"ts_code": "000001.SH,399001.SZ,399006.SZ,000688.SH,399106.SZ,899050.BJ"}, "")
	run("board-dc", "rt_idx_k", params{"ts_code": "BK1033.DC"}, "")
	run("sw", "rt_sw_k", params{}, "")
	for _, api := range []string{"rt_min_daily", "rt_idx_min", "rt_idx_min_daily"} {
		code := "600000.SH"
		if api != "rt_min_daily" {
			code = "000001.SH"
		}
		run("today", api, params{"ts_code": code, "freq": "1MIN"}, "")
	}
	run("stocks", "stk_mins", params{"ts_code": "600000.SH,300750.SZ", "freq": "1min", "start_date": iso(day) + " 09:30:00", "end_date": iso(day) + " 15:00:00"}, "")
	run("bulk", "dc_member", params{"trade_date": day, "limit": "8000", "offset": "0"}, "trade_date,ts_code,con_code")
	run("bulk2", "dc_member", params{"trade_date": day, "limit": "8000", "offset": "8000"}, "trade_date,ts_code,con_code")
}

func TestBatchEdges(t *testing.T) {
	if os.Getenv("QUOTE_PROBE") == "" {
		t.Skip("direct probes")
	}
	if e := configure(os.Getenv("OBSERVE_CONFIG")); e != nil {
		t.Fatal(e)
	}
	dir = t.TempDir()
	d, e := catalog()
	if e != nil {
		t.Fatal(e)
	}
	var codes []string
	for c := range d.Names {
		codes = append(codes, c)
	}
	slices.Sort(codes)
	check := func(api, label string, p params, fields string) table {
		start := time.Now()
		v, e := request(api, p, fields)
		codes := map[string]bool{}
		for _, r := range v.Items {
			codes[str(r[0])] = true
		}
		t.Logf("%s %s %dms rows=%d distinct=%d more=%v err=%v first=%v", api, label, time.Since(start).Milliseconds(), len(v.Items), len(codes), v.Has_more, e, v.Items[:min(1, len(v.Items))])
		return v
	}
	check("rt_idx_k", "exchange", params{"ts_code": "000001.SH,399001.SZ,399006.SZ,000688.SH,399106.SZ"}, "ts_code,trade_time,pre_close,close,amount")
	check("rt_k", "6001 entries incl repeats", params{"ts_code": strings.Join(append(slices.Clone(codes), codes[:6001-len(codes)]...), ",")}, "ts_code,trade_time")
	check("rt_min", "explicit all", params{"ts_code": strings.Join(codes, ","), "freq": "1MIN"}, "ts_code,freq,time,close")
	check("dc_member", "multi", params{"trade_date": "20261210", "ts_code": "BK1033.DC,BK1244.DC"}, "ts_code,trade_date,con_code")
	for i := 0; i < 6; i++ {
		v := check("rt_k", fmt.Sprint("bounded-burst-", i), params{"ts_code": "300750.SZ"}, "ts_code,name,trade_time,pre_close,open,high,low,close,vol,amount,num,bid_price1,bid_volume1,ask_price1,ask_volume1")
		if len(v.Items) == 0 {
			break
		}
	}
}
