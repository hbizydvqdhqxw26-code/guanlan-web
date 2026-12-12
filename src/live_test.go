package main

import (
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"testing"
	"time"
)

// Independent end-to-end checks run against a real, already running instance.
func TestLive(t *testing.T) {
	if os.Getenv("WEB_LIVE") == "" {
		t.Skip("set WEB_LIVE to a local Guanlan URL")
	}
	get := func(route string) map[string]any {
		resp, err := http.Get(os.Getenv("WEB_LIVE") + "/api/" + route)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var v map[string]any
		if err = json.NewDecoder(resp.Body).Decode(&v); err != nil || resp.StatusCode != 200 {
			t.Fatalf("%s %v %v", route, err, v["error"])
		}
		return v
	}
	m := get("market?date=20261211")
	if m["date"] != "20261211" || m["total"].(float64) < 5000 {
		t.Fatal("day or universe")
	}
	if m["up"].(float64)+m["down"].(float64)+m["flat"].(float64) != m["total"] {
		t.Fatal("breadth")
	}
	q := url.Values{"date": {"20261211"}, "q": {"000001.SZ"}}
	r := get("screen?" + q.Encode())
	x := r["rows"].([]any)[0].(map[string]any)
	k := get("stock?date=20261211&code=000001.SZ")
	bars := k["bars"].([]any)
	if x["close"] != 12.10 || bars[len(bars)-1].(map[string]any)["close"] != x["close"] {
		t.Fatal("20261211 raw price mismatch")
	}
	check := func(o map[string]any, field string, want float64) {
		t.Helper()
		if o[field] != want {
			t.Fatalf("%s=%v want %v", field, o[field], want)
		}
	}
	for field, want := range map[string]float64{"total": 5579, "up": 2924, "down": 2479, "flat": 176, "median": 0.17} {
		check(m, field, want)
	}
	sum := 0.
	for _, v := range m["bins"].([]any) {
		sum += v.(map[string]any)["count"].(float64)
	}
	if sum != 5579 {
		t.Fatal("breadth buckets")
	}
	s := get("sentiment?date=20261211")
	for field, want := range map[string]float64{"ztCount": 57, "zbCount": 15, "dtCount": 6, "yztCount": 59, "height": 5, "firstCount": 42, "multi": 15, "premium": 2.19, "seal": 79.17} {
		check(s, field, want)
	}
	check(m, "basicCount", 5579)
	check(get("flow?date=20261211"), "coverage", 5579)
	check(get("minute?date=20261204&code=300750.SZ")["rows"].([]any)[240].(map[string]any), "close", 205.02)
	board := get("screen?date=20261211&board=BK1033.DC")
	check(board, "members", 109)
	for name, want := range map[string]float64{"up": 66, "down": 38, "flat": 5, "median": .28} {
		check(board["stats"].(map[string]any), name, want)
	}
	check(get("screen?date=20261211&board=BK1184.DC"), "members", 352)
	for adj, want := range map[string]float64{"qfq": 206.34, "hfq": 403.766112} {
		tick := get("stock?date=20261211&code=300750.SZ&adj=" + adj)
		check(tick["quote"].(map[string]any), "pe", 10.8873)
		bars := tick["bars"].([]any)
		check(bars[len(bars)-1].(map[string]any), "close", want)
	}
	check(get("sentiment?date=20261209"), "ztCount", 53)
	check(get("sentiment?date=20261210"), "ztCount", 59)
	first := get("screen?date=20261211&pool=zt&nost=1&minlevel=1&maxlevel=1&study=1")
	check(first, "count", 42)
	check(get("track?anchor=20261210&date=20261211&pool=zt"), "total", 59)
	check(get("lhb?date=20261211&code=000530.SZ")["BUY"].([]any)[0].(map[string]any), "buy", 161140557.27)
	for _, tf := range []string{"D", "W", "M"} {
		series := get("stock?code=300750.SZ&date=20261211&period=" + tf)["bars"].([]any)
		last := series[len(series)-1].(map[string]any)
		check(last, "close", 206.34)
		if last["date"] != "20261211" || last["ma5"] == nil || last["macd"] == nil {
			t.Fatal("bar alignment", tf)
		}
		if tf == "D" {
			sum := 0.
			for _, b := range series[len(series)-5:] {
				sum += b.(map[string]any)["close"].(float64)
			}
			check(last, "ma5", sum/5)
			c := get("chart?code=300750.SZ&date=20261211&adj=raw&count=1")
			lines := c["series"].(map[string]any)
			check(last, "ma5", lines["ma"].(map[string]any)["s1"].([]any)[0].(float64))
			check(last, "macd", lines["macd"].(map[string]any)["hist"].([]any)[0].(float64))
		}
	}
	minute := get("minute?date=20261211&code=300750.SZ")["rows"].([]any)
	if len(minute) != 241 || minute[120].(map[string]any)["time"] != "11:30" || minute[121].(map[string]any)["time"] != "13:01" || minute[240].(map[string]any)["time"] != "15:00" {
		t.Fatal("minute boundaries", len(minute))
	}
	check(minute[240].(map[string]any), "close", 206.34)
	for _, uri := range []string{"market?date=20261212", "book?date=20261209&code=300750.SZ", "screen?minpct=NaN", "stock?code=wrong", "track?date=20261210&anchor=20261211"} {
		resp, e := http.Get(os.Getenv("WEB_LIVE") + "/api/" + uri)
		if e != nil {
			t.Fatal(e)
		}
		resp.Body.Close()
		if resp.StatusCode != 422 {
			t.Fatalf("expected failure %s", uri)
		}
	}
	for _, p := range []string{"sentiment", "sectors", "history", "market"} {
		if get(p + "?date=20261210")["date"] != "20261210" {
			t.Fatal("as of " + p)
		}
	}
}

func TestPermissions(t *testing.T) {
	if os.Getenv("PROBE") == "" {
		t.Skip("live Tushare permissions")
	}
	if e := configure(os.Getenv("PROBE_CONFIG")); e != nil {
		t.Fatal(e)
	}
	t.Log(time.Now().UTC())
	for _, api := range []string{"daily", "daily_basic", "stk_limit", "limit_list_d", "top_list", "top_inst", "ths_daily", "ths_hot", "kpl_list", "moneyflow_ind_ths", "moneyflow", "dc_index", "dc_member", "index_daily", "stock_basic", "adj_factor", "stk_mins", "rt_k", "ths_member", "limit_cpt_list", "limit_step", "trade_cal", "index_weight", "fut_daily", "moneyflow_hsgt", "moneyflow_mkt_dc", "cyq_perf"} {
		t.Run(api, func(t *testing.T) {
			t.Parallel()
			p := params{"trade_date": "20261211", "limit": "3"}
			switch api {
			case "stock_basic":
				p = params{"list_status": "L", "limit": "3"}
			case "trade_cal":
				p = params{"exchange": "SSE", "start_date": "20261201", "end_date": "20261211"}
			case "index_weight":
				p = params{"index_code": "000300.SH", "start_date": "20261101", "end_date": "20261211", "limit": "3"}
			case "dc_member":
				p["ts_code"] = "BK0420.DC"
			case "ths_member":
				p = params{"ts_code": "885556.TI", "limit": "3"}
			case "rt_k":
				p = params{"ts_code": "000001.SZ"}
			case "stk_mins":
				p = params{"ts_code": "000001.SZ", "freq": "1min", "start_date": "2026-12-11 09:30:00", "end_date": "2026-12-11 15:00:00", "limit": "3"}
			}
			d, e := request(api, p, "")
			if e != nil {
				t.Log(api, e)
				return
			}
			t.Log(api, len(d.Items), d.Fields)
			if len(d.Items) > 0 {
				t.Logf("%.280s", toJSON(d.Items[0]))
			}
		})
	}
}

// Mix long-lived, real per-day caches with frequently used, short-lived views.
func TestHotResearch(t *testing.T) {
	if os.Getenv("WEB_LIVE") == "" {
		t.Skip("requires a local service and Tushare data")
	}
	fetch := func(path string) map[string]any {
		r, err := http.Get(os.Getenv("WEB_LIVE") + "/api/" + path)
		if err != nil {
			t.Fatal(err)
		}
		defer r.Body.Close()
		var v map[string]any
		if json.NewDecoder(r.Body).Decode(&v) != nil || r.StatusCode != 200 {
			t.Fatalf("%s %v", path, v["error"])
		}
		return v
	}
	fetch("history?code=300750.SZ&date=20261211&days=10")
	fetch("history?days=30&date=20261211")
	routes := []string{"market?date=20261211", "indices?date=20261211", "sentiment?date=20261211", "sectors?group=industry&date=20261211", "screen?board=BK1033.DC&study=1&date=20261211", "stock?code=300750.SZ&adj=qfq&date=20261211", "history?days=30&date=20261211", "track?anchor=20261210&pool=zt&date=20261211"}
	for _, r := range routes {
		fetch(r)
	}
	a := fetch("stats")
	for range 10 {
		for _, r := range routes {
			fetch(r)
		}
	}
	b := fetch("stats")
	for _, k := range []string{"computations", "external", "pid"} {
		t.Log(k, a[k], b[k])
		if a[k] != b[k] {
			t.Error("重复读取", k)
		}
	}
}
