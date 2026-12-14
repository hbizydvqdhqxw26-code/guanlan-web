package main

import (
	"math"
	"net/url"
	"testing"
	"time"
)

func TestIndependentReferenceAndDatedST(t *testing.T) {
	const day = "20261211"
	tables := identitySample(t, day)
	// The directory name and raw pct are deliberately misleading.
	tables["stock_basicL"].Items[1][1] = "ST旧称"
	tables["stock_st"] = table{Items: [][]any{{"300750.SZ", day}}}
	tables["daily"].Items[1][7] = -40.
	got, err := screen(day, url.Values{"nost": {"1"}})
	if err != nil {
		t.Fatal(err)
	}
	rows := got["rows"].([]obj)
	if len(rows) != 1 || rows[0]["code"] != "000001.SZ" || rows[0]["pct"] != 10. || rows[0]["referenceSource"] != "stk_limit.pre_close" {
		t.Fatal(rows)
	}
	for _, rt := range []bool{true, false} {
		ref, src := reference(10., rt, 9.)
		if ref != 10 || rt != (src == "rt_k.pre_close") || !rt && src != "daily.pre_close" {
			t.Fatal(rt, ref, src)
		}
	}
	if !math.IsNaN(pct(10, 0)) {
		t.Fatal("missing reference became a return")
	}
}

func TestNoSTOrClosingPool(t *testing.T) {
	const day = "20261211"
	tables := identitySample(t, day)
	delete(mem, "pools"+day)
	if _, err := screen(day, url.Values{"nost": {"1"}}); err == nil {
		t.Fatal("no ST table was treated as all ordinary")
	}
	got, err := screen(day, url.Values{})
	if err != nil || got["count"] != 2 {
		t.Fatal(err, got)
	}
	s := sentimentSummary(day)
	if s["ztCount"] != nil || s["dtCount"] != nil || s["seal"] != nil {
		t.Fatal(s)
	}
	f := frame{date: day, rows: []quote{{Code: "300750.SZ", Close: 240, High: 240, NoPct: true}}}
	f.enrich(nil, tables["stk_limit"])
	if f.sent["stIncomplete"] != true || f.sent["ztCount"] != 1 || f.sent["seal"] != nil || f.sent["atLimitPct"] != 100. || f.sent["zt"].([]obj)[0]["fund"] != nil {
		t.Fatal(f.sent)
	}
	sample := groupSample(takeSample(&f), map[string]bool{"300750.SZ": true})
	if sample["ztCount"] != 1 || sample["memberMedianPct"] != nil {
		t.Fatal(sample)
	}
}

func TestLimitPricesAndPriorOutcomes(t *testing.T) {
	const day = "20261211"
	bands := table{Items: [][]any{
		{"301661.SZ", day, 468.61, 999999.999, 0.01}, {"920113.BJ", day, 32.52, 99999.99, 0.},
		{"300750.SZ", day, 202.12, 242.54, 161.7}, {"920475.BJ", day, 9.34, 12.14, 6.54},
		{"000001.SZ", day, nil, 13.30, 10.88}, {"688825.SH", day, 41.75, 50.1, 33.4},
	}}
	f := frame{date: day, replay: true, rows: []quote{
		{Code: "301661.SZ", Close: 468.61}, {Code: "920113.BJ", Close: 44.07},
		{Code: "300750.SZ", High: 242.54, Close: 181.91, Pct: -10},
		{Code: "920475.BJ", High: 9.34, Close: 6.54, Pct: -29.98},
		{Code: "000001.SZ", High: 13.30, Close: 13.30, NoPct: true},
		{Code: "688825.SH", High: 50.1, Close: 50.1, Pct: 20},
	}}
	f.enrich([]poolRow{{C: "300750", Lbc: 1}, {C: "920475", Lbc: 1}, {C: "000001", Lbc: 1}}, bands)
	s := f.sent
	risk := sentimentDetails(s, true)["risk"].([]obj)
	if f.limitCoverage != 4 || len(risk) != 1 || risk[0]["code"] != "920475.BJ" || s["ztCount"] != 2 || s["zbCount"] != 1 || s["dtCount"] != 1 || s["atLimitPct"] != 66.67 || s["promotionBase"] != 3 || s["promotion"] != 33.33 || s["premiumBase"] != 2 || s["premium"] != -19.99 {
		t.Fatal(f.limitCoverage, risk, s)
	}
	if (quote{Close: 13.299, High: 13.299}).events(13.3, 10.88, false).upper != false {
		t.Fatal("rounded into a hit")
	}
}

func TestOfficialPoolUsesIndependentDailyReturns(t *testing.T) {
	const day, prev = "20261211", "20261210"
	tables := identitySample(t, day)
	delete(mem, "pools"+day)
	memo("calendar"+sessionDate(now()), time.Minute, func() ([]string, error) { return []string{day, prev}, nil })
	memo("limits"+prev, time.Minute, func() (map[string][]poolRow, error) {
		return map[string][]poolRow{"zt": {{C: "000001", Lbc: 1}, {C: "300750", Lbc: 1}}}, nil
	})
	tables["limit_list_d"] = table{Items: [][]any{{day, "000001.SZ", "", 99., 2., 1234., "93000", "93000", 0., 2., "U"}}}
	tables["stk_limit"].Items[0][2] = nil
	tables["daily"].Items[0][7] = 99.
	tables["daily"].Items[1][7] = 99.
	s := sentimentSummary(day)
	if s["zt"].([]obj)[0]["pct"] != 10. || s["premium"] != 10. || s["premiumBase"] != 1 || s["promotionBase"] != 2 || s["promotion"] != 50. || s["seal"] != 100. {
		t.Fatal(s)
	}
	d, err := dayFor(day)
	if err != nil || d.Rows[d.ByCode["000001.SZ"]].Turn != nil {
		t.Fatal("pool turnover leaked into daily_basic", err)
	}
}

func TestRound3RealFacts(t *testing.T) {
	chartHistoryTest(t)
	const day = "20261211"
	d, err := dayFor(day)
	if err != nil {
		t.Fatal(err)
	}
	funds, err := stockFunds(day)
	if err != nil || funds["688825.SH"]["net"] != 2334314200. {
		t.Fatal(err, funds["688825.SH"])
	}
	boards, err := boardQuotes(day, "industry")
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, r := range boards {
		if r["code"] == "BK1244" {
			q := r["quote"].(obj)
			found = q["mainNet"] == -920845696. && q["indexChangePct"] == 4.08 && q["memberMedianPct"] == nil && q["changePct"] == nil
		}
	}
	if !found {
		t.Fatal("industry amount or return changed")
	}
	for _, q := range d.Rows {
		if !q.NoPct && q.Pct != pct(q.Close, q.Prev) {
			t.Fatal(q.Code, q.Pct)
		}
		if q.Code == "300750.SZ" && (q.Shares != 55160311 || q.Amount != 11233335270.52 || round(q.VWAP, 3) != 203.649) {
			t.Fatal(q)
		}
	}
	for _, r := range sentimentSummary(day)["yzt"].([]obj) {
		if r["pct"] != d.Rows[d.ByCode[str(r["code"])]].Pct {
			t.Fatal(r)
		}
	}
	t.Logf("%d daily returns, %d industry rows, stock and industry flows in yuan", len(d.Rows), len(boards))
}
