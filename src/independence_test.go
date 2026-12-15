package main

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestSeparateDenominators(t *testing.T) {
	const day = "20261211"
	for _, field := range []int{2, 3, 4, 5, 6, 8, 9} {
		t.Run(strings.Split(dailyFields, ",")[field], func(t *testing.T) {
			tables := identitySample(t, day)
			tables["daily"].Items[0][field] = nil
			if field == 6 {
				tables["stk_limit"].Items[0][2] = nil
			}
			data, err := dayFor(day)
			if err != nil {
				t.Fatal(err)
			}
			stats := data.Summary
			comp := stats
			missingPct := field == 5 || field == 6
			if !comparableMetric(comp, "up") != missingPct || !comparableMetric(comp, "amount") != (field == 9) || (stats["total"] == 1) != missingPct || (stats["amountCount"] == 1) != (field == 9) || (stats["traded"] == 1) != (field == 5) {
				t.Fatal(field, stats, comp)
			}
		})
	}
}
func TestPartialPublishesWithoutRewritingPinnedMarket(t *testing.T) {
	const day = "20261211"
	q := quoteFeed{changed: make(chan struct{})}
	full := sampleFrame("11:00:00", 1)
	q.finish(full, nil, obj{"date": day}, time.Second)
	part := sampleFrame("11:01:00", 2)
	part.rows[0].Close = 206.34
	part.coverage = coverage{Expected: 5579, Valid: 1, Missing: 5578}
	part.enrich(nil, table{})
	q.finish(part, nil, obj{"date": day}, time.Second)
	got, err := q.read("")
	if err != nil || got != part || q.version != 2 || q.frames[1] != full || part.dayBar("300750.SZ")["close"] != 206.34 || part.stats["sampleOnly"] != true || comparableMetric(part.stats, "up") || part.stats["up"] == nil {
		t.Fatal(err, q.version, part.stats)
	}
	// A late sample may be newer than the published market but older than the latest subset.
	late := sampleFrame("11:00:30", 4)
	late.stats["sampleOnly"] = true
	q.finish(late, nil, obj{"date": day}, time.Second)
	if got, err := q.read(""); err != nil || got != part || q.version != 2 || q.frames[1] != full || q.state["error"] == nil {
		t.Fatal("late sample replaced a newer observation")
	}
	older := sampleFrame("11:05:00", 3)
	older.date = "20261210"
	older.stats["sampleOnly"] = true
	q.finish(older, nil, obj{"date": day}, time.Second)
	if q.frames[0] != part || q.state["error"] == nil {
		t.Fatal("older session replaced sample")
	}
}

func TestIndependentIndicesAndClosedMinutes(t *testing.T) {
	const day = "20261211"
	at, _ := time.ParseInLocation(time.DateTime, "2026-12-11 11:00:00", sh)
	data := table{Fields: strings.Split(idxFields, ",")}
	for _, code := range strings.Split(idxCodes, ",") {
		data.Items = append(data.Items, []any{code, at.Format(time.DateTime), 10., 11., 100.})
	}
	data.Items[1][1] = "2026-12-10 11:00:00"
	data.Items[2][2] = nil
	data.Items = append(data.Items, []any{"899050.BJ", at.Format(time.DateTime), 10., 11., 200.})
	valid, err := checkIndex(data, day, "盘中", at)
	if err == nil || len(valid.Items) != 4 || indexAmount(valid, day)["today"] != 200. {
		t.Fatal(valid, err)
	}
	data.Items = append(data.Items, data.Items[0])
	if valid, _ = checkIndex(data, day, "盘中", at); len(valid.Items) != 3 || indexAmount(valid, day) != nil {
		t.Fatal(valid)
	}
	data.Has_more = true
	if valid, err = checkIndex(data, day, "盘中", at); err == nil || !valid.Has_more || len(valid.Items) != 3 || indexAmount(valid, day) != nil {
		t.Fatal(valid, err)
	}
	// Minute boundaries remain strict for a selected security. Market
	// observations no longer require all securities to have a closed bar.
	t1, e := clipDayBars(table{Items: [][]any{
		{"300750.SZ", "1MIN", "2026-12-11 11:01:00", 241., 241., 241., 241., 1000., 241000.},
		{"300750.SZ", "1MIN", at.Format(time.DateTime), 240., 240., 240., 240., 1000., 240000.},
	}}, "300750.SZ", day, "11:00", "1", nil)
	if e != nil || len(t1.Items) != 1 || t1.Items[0][5] != 240. {
		t.Fatal(t1, e)
	}

}

func TestPoolFieldsAndFeedback(t *testing.T) {
	const day = "20261211"
	tables := identitySample(t, day)
	tables["limit_list_d"] = table{Items: [][]any{
		{day, "300750.SZ", "甲", nil, 1., nil, "93000", nil, 2., nil, "Z"},
		{day, "000001.SZ", "乙", -10., nil, 120., nil, "145700", nil, nil, "D"},
		{day, "600000.SH", "丙", 10., 1., 100., "93000", "93000", 0., 2., "U"},
		{day, "600001.SH"},
		{"20261210", "600002.SH", "丁", 10., 1., 100., "93000", "93000", 0., 2., "U"},
	}}
	pools, err := limitList(day)
	if err == nil || len(pools["zt"]) != 1 || len(pools["zb"]) != 1 || len(pools["dt"]) != 1 {
		t.Fatal(pools, err)
	}
	out := poolSummary(day, poolSet{Rows: pools, PoolError: err.Error()})
	opened := out["zb"].([]obj)[0]
	if out["sampleOnly"] != true || out["seal"] != 50. || opened["pct"] != nil || opened["last"] != "" || opened["fund"] != nil || out["dt"].([]obj)[0]["first"] != "" {
		t.Fatal(out)
	}
	f := frame{date: day, st: map[string]bool{}, rows: []quote{
		{Code: "300750.SZ", Prev: 200, Close: 220, Pct: 10, High: 220},
		{Code: "000001.SZ", Close: 11, High: 11, NoPct: true},
	}}
	f.enrich([]poolRow{{C: "300750", Lbc: 1}, {C: "000001", Lbc: 1}}, table{Items: [][]any{{"000001.SZ", day, nil, 11., 9.}}})
	if f.sent["premium"] != 10. || f.sent["premiumBase"] != 1 || f.sent["promotion"] != 100. || f.sent["promotionBase"] != 1 || f.sent["ztCount"] != 1 || f.stats["total"] != 1 {
		t.Fatal(f.sent, f.stats)
	}
}

func TestHistoryWithoutPools(t *testing.T) {
	const todayDay = "20261211"
	identitySample(t, todayDay)
	days := []string{todayDay, "20261210"}
	for index, day := range days {
		summary := summarize([]quote{{Close: 10, Pct: float64(index), Amount: 100}})
		summary["missingPools"] = []string{"zt", "dt", "zb", "yzt"}
		memo("day"+day, time.Minute, func() (*dayData, error) {
			return &dayData{Summary: summary, Pools: poolSet{Missing: summary["missingPools"].([]string)}}, nil
		})
		memo("summary"+day, time.Minute, func() (obj, error) { return obj{}, nil })
	}
	report, err := history(days, "", "")
	if err != nil {
		t.Fatal(err)
	}
	diff := report["change"].(obj)
	if diff["up"] != -1. || diff["flat"] != 1. || diff["median"] != -1. || diff["seal"] != nil || diff["ztCount"] != nil {
		t.Fatal(report)
	}
}

func TestBoardAmountRollback(t *testing.T) {
	set := map[string]bool{"000001.SZ": true, "300750.SZ": true}
	f := frame{base: &sample{clock: "10:00:00", rows: map[string]tick{}}, sample: &sample{clock: "10:05:00", rows: map[string]tick{}}}
	for code := range set {
		f.base.rows[code] = tick{amount: 100}
	}
	f.sample.rows["000001.SZ"] = tick{amount: 50}
	f.sample.rows["300750.SZ"] = tick{amount: 200}
	if prices, amounts := f.sameWindow(set); !prices || amounts {
		t.Fatal(prices, amounts)
	}
}

func TestMissingHighDoesNotRevokeTouch(t *testing.T) {
	state := map[string]*minuteState{"000001.SZ": {ref: 10, up: 11, down: 9}}
	points := map[string]minutePoint{"000001.SZ": {Close: 11, Amount: 1100}}
	first := processTestInterval("09:30", points, state, 0)
	points["000001.SZ"] = minutePoint{Close: 10.8, High: 10.9, Amount: 1080}
	next := processTestInterval("09:45", points, state, 0)
	if first["atUp"] != 1 || next["touched"] != 1 || next["offHigh"] != 1 {
		t.Fatal(first, next)
	}
}

func TestPriorPoolPartial(t *testing.T) {
	const day, prev = "20261211", "20261210"
	identitySample(t, day)
	delete(mem, "pools"+day)
	memo("calendar"+sessionDate(now()), time.Minute, func() ([]string, error) { return []string{day, prev}, nil })
	memo("limits"+day, time.Minute, func() (map[string][]poolRow, error) {
		return map[string][]poolRow{"zt": {{C: "000001", Lbc: 2}}, "zb": {}, "dt": {}}, nil
	})
	memo("limits"+prev, time.Minute, func() (map[string][]poolRow, error) {
		return map[string][]poolRow{"zt": {{C: "000001", Lbc: 1}}}, fmt.Errorf("正式池跳过 2 条异常记录")
	})
	out := sentiment(day)
	if out["promotion"] != 100. || out["promotionBase"] != 1 || out["sampleOnly"] != true || out["priorError"] == nil || out["ztCount"] != 1 {
		t.Fatal(out)
	}
}

func TestProcessKeepsPricesAcrossGap(t *testing.T) {
	const day = "20261211"
	tables := identitySample(t, day)
	tables["stk_mins"] = table{Items: [][]any{
		{"300750.SZ", "2026-12-11 09:30:00", 201., 201., 201., 201., 100., 20100.},
		{"300750.SZ", "2026-12-11 10:00:00", 202., 202., 202., 202., 100., 20200.},
		{"000001.SZ", "2026-12-11 09:30:00", 10., 10., 10., 10., 100., 1000.},
		{"000001.SZ", "2026-12-11 09:45:00", 10., 10., 10., 10., 100., 1000.},
		{"000001.SZ", "2026-12-11 10:00:00", 11., 11., 11., 11., 100., 1100.},
	}}
	got, err := marketProcess(day, "10:00", 15, tables["stk_limit"], nil)
	if err != nil || !got.Partial || got.BarCount != 5 || len(got.Rows) != 3 || got.Rows[1]["received"] != 1 || got.Rows[1]["sampleOnly"] != true || got.Rows[1]["total"] != 1 || got.Rows[2]["up"] != 2 || len(got.Last) != 2 || !got.Last[1].MissingAmount || got.Last[0].Amount != 3100 {
		t.Fatal(got, err)
	}
}

func TestBJRegularSessionAndMatchedVWAP(t *testing.T) {
	const day, code = "20261211", "920475.BJ"
	tables := identitySample(t, day)
	bar := func(stamp string, vol, amount any) []any {
		return []any{code, "2026-12-11 " + stamp, 10., 10., 10., 10., vol, amount}
	}
	raw := table{Items: [][]any{bar("14:57:00", 533715., 5337150.), bar("15:00:00", 0., 0.), bar("15:01:00", 3275., 32750.), bar("15:30:00", 200000., 2000000.)}}
	for _, test := range [][2]string{{"rt_min", "1"}, {"stk_mins", "5"}, {"idx_mins", "1"}} {
		_, times := regularMinutes(test[0], code, test[1], raw)
		if len(times) != 0 {
			t.Fatal(test, times)
		}
	}
	if minuteEnd("stk_mins", code, "1", "14:59") != "14:59" || minuteEnd("stk_mins", "300750.SZ", "1", "15:00") != "15:00" {
		t.Fatal("cutoff moved")
	}
	regular, _ := regularMinutes("stk_mins", code, "1", raw)
	if len(regular.Items) != 2 {
		t.Fatal(regular)
	}
	c := chartWindow{code: code, day: day, until: "15:00"}
	if got, e := c.aggregateMinutes(minuteFixtureTable(c.day, regular)); e != nil || finite(got.Volume) || got.RawClose != 10 {
		t.Fatal(got, e)
	}
	for _, clock := range sessionKeys(1, "14:59") {
		if clock != "14:57" {
			regular.Items = append(regular.Items, bar(clock+":00", 0., 0.))
		}
	}
	candle, err := c.aggregateMinutes(minuteFixtureTable(c.day, regular))
	if err != nil || candle.Volume*100 != 536990 || candle.Volume*100+num(raw.Items[3][6]) != 736990 {
		t.Fatal(candle, err)
	}
	tables["stk_mins"] = table{Items: [][]any{bar("09:30:00", 100., 1000.), bar("09:31:00", 900., nil), bar("09:32:00", 100., 1200.)}}
	data, err := intraday(day, code, "09:32", false)
	if err != nil {
		t.Fatal(err)
	}
	rows := data["rows"].([]obj)
	if rows[1]["vol"] != 9. || rows[1]["close"] != 10. || rows[1]["avg"] != nil || rows[2]["avg"] != nil || rows[2]["cumShares"] != 1100. {
		t.Fatal(rows)
	}
}

// Feed single raw intervals into the same cumulative state as minute assets.
func processTestInterval(clock string, bars map[string]minutePoint, state map[string]*minuteState, prior int) obj {
	totals := map[string]minutePoint{}
	for code, b := range bars {
		q := *state[code]
		q.accumulate(b)
		q.Code = code
		totals[code] = q.minutePoint
	}
	return processMinute(clock, totals, state, prior)
}
