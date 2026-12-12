package main

import (
	"fmt"
	"maps"
	"os"
	"slices"
	"strings"
	"testing"
	"time"
)

// Opt in only. Query the configured account without hitting the service cache.
func TestP0Sources(t *testing.T) {
	day := os.Getenv("P0_PROBE")
	if day == "" {
		t.Skip("set P0_PROBE=YYYYMMDD")
	}
	if e := configure(os.Getenv("OBSERVE_CONFIG")); e != nil {
		t.Fatal(e)
	}
	t.Log("request Shanghai", now().Format(time.DateTime))
	type rows map[string][]any
	read := func(api string, p params, fields string) rows {
		st := time.Now()
		v, e := request(api, p, fields)
		if e != nil {
			t.Log(api, e)
			return nil
		}
		m := rows{}
		i := max(0, slices.Index(v.Fields, "ts_code"))
		n := 0
		for _, r := range v.Items {
			if len(r) != len(v.Fields) {
				t.Fatal(api, "bad width")
			}
			m[str(r[i])] = r
			if k := slices.Index(v.Fields, "trade_date"); k >= 0 && r[k] != day {
				n++
			}
		}
		var eg any
		if len(v.Items) > 0 {
			eg = v.Items[0]
			if r := m["300750.SZ"]; r != nil {
				eg = r
			}
		}
		t.Logf("%s rows=%d unique=%d otherDate=%d more=%v ms=%d fields=%s sample=%v", api, len(v.Items), len(m), n, v.Has_more, time.Since(st).Milliseconds(), strings.Join(v.Fields, ","), eg)
		return m
	}
	p := params{"trade_date": day}
	fields := "ts_code,name,list_status,list_date,delist_date"
	stocks := read("stock_basic", params{"list_status": "L"}, fields)
	read("stock_basic", params{"list_status": "D"}, fields)
	read("stock_basic", params{"list_status": "P"}, fields)
	read("trade_cal", params{"start_date": day, "end_date": day, "exchange": "SSE"}, "")
	bak := read("bak_basic", p, "")
	st := read("stock_st", p, "")
	sus := read("suspend_d", p, "")
	read("bse_mapping", params{}, "")
	pre := read("stk_premarket", p, "ts_code,trade_date,total_share,float_share,pre_close,up_limit,down_limit")
	band := read("stk_limit", p, "ts_code,trade_date,pre_close,up_limit,down_limit")
	d := read("daily", p, dailyFields)
	b := read("daily_basic", p, basicFields+",total_share,float_share")
	flow := read("moneyflow_dc", p, "trade_date,ts_code,name,pct_change,net_amount,net_amount_rate,buy_sm_amount")
	read("limit_list_d", p, "trade_date,ts_code,limit")
	diff := func(a, b rows) string {
		var codes []string
		for c := range a {
			if b[c] == nil {
				codes = append(codes, c)
			}
		}
		slices.Sort(codes)
		return fmt.Sprintf("%d %v", len(codes), codes[:min(10, len(codes))])
	}
	for _, x := range []struct {
		name string
		m    rows
	}{{"stocks", stocks}, {"pre", pre}, {"band", band}, {"bak", bak}, {"basic", b}, {"flow", flow}} {
		t.Log(x.name, "minus daily", diff(x.m, d), "daily minus it", diff(d, x.m))
	}
	t.Log("suspend", sus, "st outside bak", diff(st, bak))
	var badBand, badCap, badRef, need int
	for c, x := range pre {
		if y := band[c]; y != nil && fmt.Sprint(x[4:]) != fmt.Sprint(y[2:]) {
			badBand++
		}
		if y := b[c]; y != nil && fmt.Sprint(x[2:4]) != fmt.Sprint(y[8:]) {
			badCap++
		}
		if y := d[c]; y != nil && x[4] != y[6] {
			badRef++
		}
		if num(x[3]) <= 0 || num(x[2]) < num(x[3]) {
			need++
		}
	}
	t.Log("pre vs limits", badBand, "shares mismatch", badCap, "prev mismatch", badRef, "bad shares", need)
	for _, api := range []string{"bak_basic", "stk_premarket", "stock_st", "daily", "daily_basic", "stk_limit"} {
		read(api, params{"trade_date": day, "limit": "2", "offset": "2"}, "ts_code,trade_date")
	}
	if os.Getenv("P0_RT") == "" {
		return
	}
	codes := slices.Sorted(maps.Keys(stocks))
	if len(codes) == 0 {
		t.Fatal("no catalog")
	}
	rt := read("rt_k", params{"ts_code": strings.Join(codes, ",")}, rtFields)
	t.Log("rt vs catalog", diff(rt, stocks), diff(stocks, rt))
	var badQuote, badStamp, noTrade, noBook int
	for c, x := range rt {
		if num(x[7]) <= 0 {
			badQuote++
		}
		if !strings.HasPrefix(str(x[2]), iso(day)) {
			badStamp++
		}
		if num(x[8]) == 0 {
			noTrade++
			if noTrade <= 6 {
				t.Log("zero", x)
			}
		}
		if slices.Contains(x[10:], nil) {
			noBook++
		}
		if y := d[c]; y != nil && c == "300750.SZ" {
			t.Log("volRatio", num(x[8])/num(y[8]), "amountRatio", num(x[9])/num(y[9]))
		}
	}
	t.Log("invalid price/date/no trade/book gap", badQuote, badStamp, noTrade, noBook)
	read("rt_min", params{"ts_code": strings.Join(codes[:min(999, len(codes))], ","), "freq": "1MIN"}, "")
	read("rt_min_daily", params{"ts_code": "300750.SZ", "freq": "1MIN"}, "")
	read("stk_mins", params{"ts_code": "300750.SZ,600000.SH", "freq": "1min", "start_date": iso(day) + " 09:30:00", "end_date": iso(day) + " 15:00:00"}, "")
}
