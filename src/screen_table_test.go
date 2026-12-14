package main

import (
	"errors"
	"net/url"
	"slices"
	"testing"
	"time"
)

func TestTableConditions(t *testing.T) {
	before := netCalls.Load()
	v, err := query("screen", url.Values{"view": {"conditions"}})
	if err != nil || before != netCalls.Load() {
		t.Fatal("condition metadata must not read market data", err)
	}
	fields := v.(obj)["fields"].(obj)
	for _, id := range slices.Concat(tableFields, scanFields) {
		d, ok := fields[id].(obj)
		if ok != (tableNumber(id) || tableBool(id)) {
			t.Fatal("filter availability", id)
		}
		if ok && (str(d["summary"]) == "" || len(d["ops"].([]string)) == 0) {
			t.Fatal("missing condition definition", id, d)
		}
	}
	if fields["volume_ratio_rt"].(obj)["summary"] == fields["volume_ratio"].(obj)["summary"] {
		t.Fatal("separate live and vendor definitions")
	}
}

func queryTable(t *testing.T, args string) obj {
	t.Helper()
	p, err := url.ParseQuery("view=table&" + args)
	if err != nil {
		t.Fatal(err)
	}
	v, err := query("screen", p)
	if err != nil {
		t.Fatal(args, err)
	}
	return v.(obj)
}

func TestTableUniverse(t *testing.T) {
	const day = "20261211"
	tables := identitySample(t, day)
	memo("calendar"+sessionDate(now()), time.Minute, func() ([]string, error) { return []string{day, "20261210"}, nil })
	tables["stock_basicL"] = table{Items: append(tables["stock_basicL"].Items,
		[]any{"600000.SH", "现在的简称", "银行", nil, "XJ", "19991110", "L", "SSE", nil},
		[]any{"301639.SZ", nil, nil, nil, nil, "20261215", "L", "SZSE", nil},
		[]any{"200002.SZ", nil, nil, nil, nil, "19930401", "L", "SZSE", nil},
		[]any{"920001.BJ", nil, nil, nil, nil, "20240102", "L", "BSE", nil},
	)}
	tables["stock_basicD"] = table{Items: append(tables["stock_basicD"].Items, []any{"600001.SH", "20010102", "20261215"})}
	tables["bak_basic"] = table{Items: [][]any{{"600000.SH", day, "旧简称"}, {"600001.SH", day, "仍上市"}}}
	tables["stock_st"] = table{Items: [][]any{{"600000.SH", day}, {"000001.SZ", "20261210"}}}
	tables["suspend_d"] = table{Items: [][]any{{"600000.SH", day, nil, "S"}, {"830001.BJ", day, nil, "S"}}}
	tables["bse_mapping"] = table{Items: [][]any{{"830001.BJ", "920001.BJ"}}}
	tables["dc_member"] = table{Items: [][]any{{day, "BK1033.DC", "300750.SZ"}, {day, "BK1033.DC", "600000.SH"}}}
	tables["stk_limit"] = table{Items: append(tables["stk_limit"].Items, []any{"830001.BJ", day, 8., 999999.999, 0.01})}
	tables["daily"] = table{Items: append(tables["daily"].Items, []any{"600001.SH", day, 0., 0., 0., 0., 13., nil, 0., 0.})}
	tables["stk_premarket"] = table{Items: [][]any{{"000001.SZ", day, 200., 100.}, {"300750.SZ", day, nil, 100.}, {"600000.SH", day, 500., nil}}}
	delete(mem, "dailyBasic:"+day)
	tables["daily_basic"] = table{Items: [][]any{{"600000.SH", day, nil, nil, -2., nil, nil, nil}, {"000001.SZ", day, 0., 0., nil, 1., 3000., 2000.}}}
	all := queryTable(t, "sort=code&order=asc")
	if all["scopeCount"] != 5 || all["count"] != 5 || all["unknown"] != 0 || all["stUnknown"] != true {
		t.Fatal(all)
	}
	rows := all["rows"].([]obj)
	if rows[0]["turnover"] != 0. || rows[0]["volume_ratio"] != 0. || rows[0]["total_mv"] != 30000000. || rows[0]["float_mv"] != 20000000. || rows[0]["volume"] != 100. || rows[0]["vwap"] != 11. || rows[0]["is_st"] != nil {
		t.Fatal("daily_basic or unknown ST", rows[0])
	}
	if rows[1]["float_mv"] != 206340000. || rows[1]["total_mv"] != nil || rows[1]["change_amount"] != 6.34 || rows[1]["peak_pct"] != 3.5 || rows[1]["open_pct"] != 0.5 {
		t.Fatal("dependent fields", rows[1])
	}
	if rows[2]["suspended"] != true || rows[2]["is_st"] != true || rows[2]["name"] != "旧简称" || rows[2]["industry"] != nil || rows[2]["price"] != nil || rows[2]["total_shares"] != 5000000. || rows[2]["pe_ttm"] != -2. {
		t.Fatal("suspended", rows[2])
	}
	if rows[3]["name"] != "仍上市" || rows[3]["pre_close"] != 13. || rows[3]["referenceSource"] != "daily.pre_close" || rows[3]["price"] != nil || rows[3]["change_pct"] != nil {
		t.Fatal("untraded", rows[3])
	}
	if rows[4]["code"] != "830001.BJ" || rows[4]["list_date"] != "20240102" || rows[4]["suspended"] != true || rows[4]["limit_up"] != nil || rows[4]["limit_down"] != nil || rows[4]["limit_up_dist_pct"] != nil {
		t.Fatal("BSE", rows[4])
	}
	s := queryTable(t, "codes=200002.SZ,000001.SH,301639,688496.SH,600001,600001.SH,920001.BJ,830001.BJ&fields=code")
	if s["scopeCount"] != 2 || !slices.Equal(s["excluded"].([]string), []string{"000001.SH", "200002.SZ", "301639.SZ", "688496.SH", "920001.BJ"}) {
		t.Fatal(s)
	}
	for args, want := range map[string]string{
		"exchange=SSE&venue=主板&board=BK1033.DC&q=旧简称":                   "600000.SH",
		"venue=SZ&board=BK1033.DC":                                      "300750.SZ",
		"venue=创业板":                                                     "300750.SZ",
		"minamount=110000&maxamount=110000&minturnover=0&maxvolume=100": "000001.SZ",
		"minfloat_mv=206340000&maxprice=206.34&minchange_pct=3.17":      "300750.SZ",
		"sort=price&offset=1&limit=1":                                   "000001.SZ",
		"sort=price&order=asc&offset=1&limit=1":                         "300750.SZ",
		"sort=amount&order=asc&offset=2&limit=1":                        "600000.SH",
		"sort=amount&order=desc&offset=2&limit=1":                       "600000.SH",
	} {
		v := queryTable(t, "fields=code&"+args)
		rs := v["rows"].([]obj)
		if len(rs) != 1 || len(rs[0]) != 1 || rs[0]["code"] != want || v["limit"] == 1 && v["count"] != 5 {
			t.Fatal(args, v)
		}
	}
	for args, want := range map[string][2]int{
		"is_st=false": {0, 4}, "is_st=true": {1, 4}, "minprice=0&suspended=false": {2, 1},
		"minprice=0&suspended=true": {0, 2}, "minprice=999&is_st=false": {0, 2},
		"q=现在的简称": {0, 0}, "q=000001": {1, 0}, "offset=9999": {5, 0},
	} {
		v := queryTable(t, "fields=code&"+args)
		if v["count"] != want[0] || v["unknown"] != want[1] {
			t.Fatal(args, v)
		}
	}
	for _, args := range []string{"minindustry=2", "minamount=NaN", "fields=alpha", "sort=bad", "order=other", "is_st=2", "offset=-1", "limit=0", "asof=expired", "until=15:01", "minprice=1&minprice=2"} {
		p, _ := url.ParseQuery("view=table&" + args)
		if _, e := query("screen", p); e == nil {
			t.Error("accepted", args)
		}
	}
	old, err := query("screen", url.Values{"minamount": {"0.1"}})
	if err != nil || old.(obj)["count"] != 1 || old.(obj)["stats"] == nil || old.(obj)["unknown"] != nil {
		t.Fatal("legacy threshold", old, err)
	}
	d, err := dayFor(day)
	if err != nil || d.Rows[d.ByCode["300750.SZ"]].Cap != nil || d.Rows[d.ByCode["000001.SZ"]].Name != "平安银行" {
		t.Fatal("mutated daily data", err)
	}
}

func TestTableLiveVersion(t *testing.T) {
	sessionClock(t, func(t *testing.T) {
		time.Sleep(3*time.Hour + 2*time.Second)
		day := today()
		const a, b, c = "300750.SZ", "000001.SZ", "600000.SH"
		u := &universe{day: day, listed: map[string]bool{a: true, b: true, c: true}, suspended: map[string]bool{}, names: map[string]security{a: {Industry: "电气设备", Spell: "NDSD"}, c: {Name: "浦发银行"}}}
		dates := []string{day, "19991231", "19991230", "19991229", "19991228", "19991227"}
		memo("calendar"+day, time.Minute, func() ([]string, error) { return dates, nil })
		for _, d := range dates[1:] {
			memo("raw"+d, time.Hour, func() (table, error) {
				return table{Items: [][]any{{a, d, nil, nil, nil, nil, nil, nil, 240., nil}}}, nil
			})
		}
		stamp := iso(day) + " 11:00:01"
		raw := table{Items: [][]any{
			{a, "宁德时代", stamp, 200., 203., 205., 201., 204., 10000., 2040000., nil, nil, nil, nil, nil},
			{b, "平安银行", stamp, 10., 10., 11., 9., 10., 10000., 100000., nil, nil, nil, nil, nil},
			{c, "浦发银行", stamp, 13., 0., 0., 0., 0., 0., 0., nil, nil, nil, nil, nil},
		}}
		usable := table{}
		cv := u.inspect(raw, "盘中", now(), nil, &usable)
		f, err := parseFrame(u, usable, stamp+".000")
		if err != nil {
			t.Fatal(err)
		}
		f.coverage = cv
		f.shares = readEquity(day, table{Items: [][]any{{a, day, nil, 80.}, {b, day, 120., nil}, {c, shift(day, -1), 100., 90.}}}).rows
		f.st = map[string]bool{b: true}
		f.applyLiveFacts(directory{Names: u.names})
		f.sample = &sample{clock: "11:00:01", median: 1, rows: map[string]tick{a: {pct: 2, amount: 2040000}}}
		f.base = &sample{clock: "10:55:01", median: 0.25, rows: map[string]tick{a: {pct: 1, amount: 2000000}}}
		newer := *f
		newer.at = iso(day) + " 11:00:02.000"
		newer.rows = slices.Clone(f.rows)
		newer.rows[0].Close = 205
		old, state, part := stream.frames, stream.state, stream.partial
		defer func() { stream.frames, stream.state, stream.partial = old, state, part }()
		stream.frames, stream.state, stream.partial = []*frame{&newer, f}, obj{"date": day}, nil
		beforeReads, beforeAPI := datasetReads.snapshot()["rt_k"], apiAttempts.snapshot()["rt_k"]
		pin := "asof=" + url.QueryEscape(f.at)
		v := queryTable(t, pin)
		roster := queryTable(t, pin+"&fields=code,name&minprice=204.5&offset=0&limit=6000")
		quotes := queryTable(t, "asof="+url.QueryEscape(newer.at)+"&fields=code,price&codes="+a+","+b)
		nextRoster := queryTable(t, "asof="+url.QueryEscape(newer.at)+"&fields=code,name&minprice=204.5&offset=0&limit=6000")
		if roster["count"] != 0 || roster["unknown"] != 1 || nextRoster["count"] != 1 || nextRoster["unknown"] != 1 || quotes["rows"].([]obj)[0]["price"] != 205. || roster["listHash"] == nextRoster["listHash"] {
			t.Fatal("member and quote observations", roster, nextRoster, quotes)
		}
		rs := v["rows"].([]obj)
		if v["live"] != true || v["asof"] != f.at || v["cutoff"] != "11:00" || v["count"] != 3 {
			t.Fatal(v)
		}
		if r := rs[0]; r["volume_ratio_rt"] != 1.1109 || r["volume_ratio"] != nil || r["price"] != 204. || r["float_mv"] != 163200000. || r["turnover"] != 1.25 || r["total_mv"] != nil || r["volume"] != 100. || r["vwap"] != 204. || r["vwap_bias_pct"] != 0. || r["from_high_pct"] != -0.49 || r["industry"] != "电气设备" || r["tradeTime"] != stamp || r["priceSource"] != "rt_k" {
			t.Fatal(r)
		}
		if r := rs[1]; r["volume_ratio_rt"] != nil || r["total_mv"] != 12000000. || r["float_mv"] != nil || r["turnover"] != nil || r["change_pct"] != 0. || r["is_st"] != true || r["amount"] != 100000. {
			t.Fatal(r)
		}
		if r := rs[2]; r["price"] != nil || r["pre_close"] != 13. || r["referenceSource"] != "rt_k.pre_close" || r["float_shares"] != nil || r["name"] != "浦发银行" {
			t.Fatal(r)
		}
		if got := queryTable(t, "q=ndsd&fields=price"); got["count"] != 1 || got["rows"].([]obj)[0]["price"] != 205. {
			t.Fatal(got)
		}
		if got := queryTable(t, pin+"&sort=total_mv&fields=code&is_st=false"); got["count"] != 2 || got["rows"].([]obj)[0]["code"] != a {
			t.Fatal(got)
		}
		if got := queryTable(t, pin+"&minvolume_ratio_rt=1.1109&maxvolume_ratio_rt=1.1109"); got["count"] != 1 || got["unknown"] != 2 {
			t.Fatal(got)
		}
		expressions := url.QueryEscape(`[{"id":"fx1","kind":"number","expr":"turnover + change_pct"},{"id":"fx2","kind":"bool","expr":"volume > ref(ma(volume,5),1)"}]`)
		live := queryTable(t, pin+"&fields=code,delta_pct,delta_amount,relative,delta_relative,fx1,fx2,main_net,in_zt&codes="+a+"&formulas="+expressions)
		row := live["rows"].([]obj)[0]
		if row["fx1"] != 3.25 || row["fx2"] != false || row["delta_pct"] != 1. || row["delta_amount"] != 40000. || row["relative"] != 1. || row["delta_relative"] != 0.25 || row["in_zt"] != nil || row["main_net"] != nil {
			t.Fatal(live)
		}
		if mem["raw"+day] != nil {
			t.Fatal("read full observation-day daily to compute live ratio")
		}
		stream.frames = stream.frames[:1]
		if _, err := query("screen", url.Values{"view": {"table"}, "asof": {f.at}}); err == nil {
			t.Error("expired version returned a different frame")
		}
		if f.rows[1].TotalCap != nil || f.rows[0].Close != 204 {
			t.Error("mutated published rows")
		}
		reads, attempts := datasetReads.snapshot()["rt_k"]-beforeReads, apiAttempts.snapshot()["rt_k"]-beforeAPI
		t.Logf("additional rt_k reads=%d requests=%d", reads, attempts)
		if reads != 0 || attempts != 0 {
			t.Error("collected new prices")
		}
	})
}

func TestTableHistoricalObservations(t *testing.T) {
	chartHistoryTest(t)
	const day = "20261211"
	dates := []string{day, "20261210", "20261209"}
	for _, until := range []string{"11:00", ""} {
		p := url.Values{"view": {"table"}, "limit": {"6000"}}
		if until != "" {
			p.Set("until", until)
		}
		v, err := screenTable(dates, day, p)
		if err != nil {
			t.Fatal(err)
		}
		rs := v["rows"].([]obj)
		if v["scopeCount"] != 5583 || len(rs) != 5583 || v["count"] != len(rs) || v["unknown"] != 0 {
			t.Fatal(until, v["scopeCount"], len(rs))
		}
		p.Set("view", "stocks")
		p.Del("limit")
		desk, err := workQuery(dates, day, p)
		if err != nil {
			t.Fatal(err)
		}
		byCode := map[string]obj{}
		for _, r := range desk["rows"].([]obj) {
			byCode[str(r["code"])] = r
		}
		suspended := 0
		for _, r := range rs {
			code := str(r["code"])
			if r["industry"] != nil {
				t.Fatal("current industry", r)
			}
			if until != "" {
				for _, key := range []string{"volume_ratio", "pe_ttm", "pb"} {
					if r[key] != nil {
						t.Fatal("future data", key, r)
					}
				}
				if code == "300750.SZ" && (r["float_shares"] != 4260617083. || r["float_mv"] != 203.19*4260617083.) {
					t.Fatal("dated capital", r)
				}
			}
			if code == "920113.BJ" && (r["referenceKind"] != "listingDay" || r["pre_close"] != 32.52 || r["limit_up"] != nil || r["limit_down"] != nil || r["limit_up_dist_pct"] != nil) {
				t.Fatal("listing day", r)
			}
			if r["suspended"] == true {
				suspended++
				if r["price"] != nil || r["pre_close"] == nil {
					t.Fatal("suspended", r)
				}
				continue
			}
			q := byCode[code]
			if q == nil || q["close"] != r["price"] || q["pct"] != r["change_pct"] || q["amount"] != r["amount"] {
				t.Fatal("quote mismatch", r, q)
			}
			if until == "" && (r["float_mv"] != optionalCell(q["float_mv"].(*float64)) || r["turnover"] != optionalCell(q["turn"].(*float64)) || r["volume_ratio"] != optionalCell(q["ratio"].(*float64))) {
				t.Fatal("daily_basic mismatch", r, q)
			}
			delete(byCode, code)
		}
		if suspended != 4 || len(byCode) != 0 {
			t.Fatal(suspended, len(byCode))
		}
		t.Log(day, v["cutoff"], len(rs), "listed", suspended, "suspended", len(rs)-suspended, "matched desk")
	}
}

func TestTableMissingTrades(t *testing.T) {
	const day = "20261211"
	tables := identitySample(t, day)
	delete(tables, "suspend_d")
	tables["daily"] = table{Items: [][]any{{"300750.SZ", day, nil, nil, nil, nil, 201., nil, 0., 0.}}}
	memo("calendar"+sessionDate(now()), time.Minute, func() ([]string, error) { return []string{day}, nil })
	v := queryTable(t, "fields=code,price,pre_close,suspended")
	r := v["rows"].([]obj)
	if v["count"] != 2 || v["sampleOnly"] != true || r[0]["price"] != nil || r[0]["pre_close"] != 10. || r[1]["pre_close"] != 201. || r[0]["suspended"] != nil {
		t.Fatal(v)
	}
	if v := queryTable(t, "suspended=false&fields=code"); v["unknown"] != 2 || v["count"] != 0 {
		t.Fatal(v)
	}
}

func TestTableReplayGapKeepsIdentities(t *testing.T) {
	const day = "20261211"
	identitySample(t, day)
	dates := []string{day, "20261210", "20261209", "20261208", "20261207", "20261204"}
	memo("calendar"+sessionDate(now()), time.Minute, func() ([]string, error) { return dates, nil })
	memo("replay"+day+"11:00", time.Minute, func() (*frame, error) { return nil, errors.New("分钟覆盖不足，不汇总") })
	const args = "until=11:00&fields=code,price,change_pct,amount,volume_ratio_rt"
	before := datasetReads.snapshot()["daily"]
	v := queryTable(t, args)
	if v["count"] != 2 || v["error"] == nil || v["cutoff"] != "11:00" || v["replay"] != true {
		t.Fatal(v)
	}
	for _, row := range v["rows"].([]obj) {
		if row["code"] == "" || row["price"] != nil || row["change_pct"] != nil || row["amount"] != nil || row["volume_ratio_rt"] != nil {
			t.Fatal(row)
		}
	}
	v = queryTable(t, args+"&minprice=1")
	if v["count"] != 0 || v["scopeCount"] != 2 || v["unknown"] != 2 {
		t.Fatal(v)
	}
	if datasetReads.snapshot()["daily"] != before {
		t.Fatal("缺少当期成交量时无需获取量比的日线基准")
	}
}
