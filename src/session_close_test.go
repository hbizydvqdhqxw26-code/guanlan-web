package main

import (
	"errors"
	"net/http"
	"net/url"
	"testing"
	"testing/synctest"
	"time"
)

// Go's test clock starts at 08:00 Shanghai. Supply the trading calendar,
// including the fake clock's first day, without changing the machine clock.
func sessionClock(t *testing.T, run func(*testing.T)) {
	t.Helper()
	synctest.Test(t, func(t *testing.T) {
		old := mem
		mem = map[string]*entry{}
		defer func() { mem = old }()
		memo("sessions20000101", 24*time.Hour, func() (table, error) { return table{Items: [][]any{{"19991230"}, {"19991231"}, {"20000101"}}}, nil })
		run(t)
	})
}

func TestShanghaiStageAndObservation(t *testing.T) {
	sessionClock(t, func(t *testing.T) {
		for _, tc := range []struct {
			clock, stage, phase, day, cut string
			live                          bool
		}{
			{"09:14:59", "盘前", "盘前", "19991231", "15:00", false},
			{"09:15:00", "开盘集合竞价", "盘前", "19991231", "15:00", false},
			{"09:25:00", "等待连续竞价", "盘前", "19991231", "15:00", false},
			{"09:30:00", "连续竞价", "盘中", "20000101", "09:30", true},
			{"11:30:00", "午间休市", "午休", "20000101", "11:30", true},
			{"13:00:00", "连续竞价", "盘中", "20000101", "13:00", true},
			{"14:57:00", "收盘集合竞价", "盘中", "20000101", "14:57", true},
			{"15:00:00", "已收盘", "已收盘", "20000101", "15:00", false},
		} {
			at, _ := time.ParseInLocation(time.DateTime, "2000-01-01 "+tc.clock, sh)
			time.Sleep(time.Until(at))
			days, e := calendar()
			if e != nil {
				t.Fatal(e)
			}
			s := session(days)
			t.Log(tc.clock, s["stage"], s["phase"], s["date"], s["cutoff"], s["preferLive"])
			if s["stage"] != tc.stage || s["phase"] != tc.phase || s["date"] != tc.day || s["cutoff"] != tc.cut || s["preferLive"] != tc.live {
				t.Error(tc, s)
			}
			if tc.phase == "盘中" && !stream.due(str(s["phase"]), days[0], now()) {
				t.Error("refresh stopped", tc)
			}
		}
		time.Sleep(19 * time.Hour)
		memo("sessions20000102", time.Hour, func() (table, error) { return table{Items: [][]any{{"20000101"}}}, nil })
		if s := session([]string{"20000101"}); s["stage"] != "休市" {
			t.Error(s)
		}
	})
}

func TestQuoteClockDuringPauses(t *testing.T) {
	sessionClock(t, func(t *testing.T) {
		for _, tc := range []struct {
			clock, stamp string
			ok           bool
		}{
			{"11:29:59", "11:25:00", true}, {"11:55:00", "11:29:58", true}, {"12:59:59", "11:30:00", true},
			{"13:00:00", "11:30:00", false}, {"14:56:59", "14:53:00", true}, {"14:59:59", "14:56:58", true},
			{"15:00:00", "14:56:58", true}, {"15:02:00", "15:00:02", true},
		} {
			at, _ := time.ParseInLocation(time.DateTime, "2000-01-01 "+tc.clock, sh)
			time.Sleep(time.Until(at))
			s := session([]string{today()})
			ph := str(s["phase"])
			if sourceClock(today(), iso(today())+" "+tc.stamp, ph, now()) != tc.ok || sourceClock(today(), "1999-12-31 "+tc.stamp, ph, now()) {
				t.Error("source", tc)
			}
			if sourceClock("19991231", "1999-12-31 "+tc.stamp, ph, now()) {
				t.Error("previous day accepted as today's quote", tc)
			}
			q := quoteFeed{changed: make(chan struct{}), state: s, frames: []*frame{{date: today(), start: tc.stamp, end: tc.stamp}}}
			if st, _ := q.status(); st["stale"] != !tc.ok {
				t.Error("feed", tc, st)
			}
			q.finish(nil, errors.New("request failed"), s, time.Second)
			if st, _ := q.status(); st["stale"] != true || st["error"] == nil {
				t.Error("lost error", tc)
			}
		}
	})
}

func TestCloseConsumptionBySymbol(t *testing.T) {
	// All optional datasets share the test transport. A live HTTP timeout
	// would advance the virtual clock and expire unrelated fixture entries.
	savedClient := client
	client = &http.Client{Transport: identityTables{}}
	defer func() { client = savedClient }()
	oldDir := dir
	dir = t.TempDir()
	defer func() { dir = oldDir }()
	if _, err := watchlist("300750.SZ"); err != nil {
		t.Fatal(err)
	}
	sessionClock(t, func(t *testing.T) {
		time.Sleep(7*time.Hour + 20*time.Second)
		const a, b = "000001.SZ", "300750.SZ"
		day := today()
		days := []string{day, "19991231"}
		u := &universe{day: day, listed: map[string]bool{a: true, b: true}}
		f := &frame{date: day, start: "14:56:59", end: "14:56:59", at: "2000-01-01 14:56:59.000", rows: []quote{
			{Code: a, stamp: "14:56:59", Close: 10, Prev: 9, Open: 10, High: 10, Low: 9, Vol: 10, Amount: 10000},
			{Code: b, stamp: "14:56:59", Close: 20, Prev: 20, Open: 20, High: 20, Low: 19, Vol: 10, Amount: 20000},
		}}
		f.stats = summarize(f.rows)
		old, state := stream.frames, stream.state
		defer func() { stream.frames, stream.state = old, state }()
		stream.frames, stream.state = []*frame{f}, session(days)
		daily := [][]any{{a, day, 10., 11., 9., 11., 9., nil, 20., 21.}, {b, day, 20., 21., 19., 21., 20., nil, 20., 41.}}
		for _, n := range []int{0, 1, 2} {
			memo("identities:"+day, time.Minute, func() (*universe, error) { return u, nil })
			memo("names"+day, time.Minute, func() (directory, error) { return directory{}, nil })
			memo("pools"+day, time.Minute, func() (poolSet, error) {
				return poolSet{Rows: map[string][]poolRow{"zt": {}}, Missing: []string{"dt", "zb", "yzt"}}, nil
			})
			memo("raw"+day, time.Minute, func() (table, error) { return table{Items: daily[:n]}, nil })
			memo("dailyBasic:"+day, time.Minute, func() (table, error) { return table{}, nil })
			memo("fundRows"+day, time.Minute, func() (map[string]obj, error) { return map[string]obj{b: {"net": 1., "name": "B"}}, nil })
			memo("st:"+day, time.Minute, func() (map[string]bool, error) { return nil, nil })
			memo("bands"+day, time.Minute, func() (table, error) { return table{}, nil })
			for _, ix := range indices {
				memo("idx"+ix[0]+day, time.Minute, func() ([]obj, error) { return []obj{{"date": day, "close": 1.}}, nil })
			}
			memo("dcSets"+day, time.Minute, func() (memberships, error) { return memberships{"BK1033.DC": {a: true, b: true}}, nil })
			memo("boards"+day+"东财二级行业", time.Minute, func() (obj, error) { return obj{"rows": []obj{{"code": "BK1033.DC", "name": "电池"}}}, nil })
			partial := n < 2
			if currentFeed(days, day, "", nil) != partial {
				t.Error("snapshot availability", n)
			}
			v, e := observe(days, day, nil)
			if e != nil || v["live"] != partial || partial && v["market"].(obj)["traded"] != f.stats["traded"] || n > 0 && v["officialMarket"].(obj)["traded"] != n || n == 2 && v["market"].(obj)["traded"] != 2 || v["closeStatus"].(obj)["moneyflow"] != nil || v["emotion"].(obj)["ztCount"] != 0 {
				t.Fatal("market", n, e, v)
			}
			funds, e := workQuery(days, day, url.Values{"view": {"flow"}})
			if e != nil || funds["status"].(obj)["valid"] != 1 || funds["coverage"] != 1 || funds["rows"].([]obj)[0]["code"] != b || funds["status"].(obj)["expected"] != 2 {
				t.Error("funds should not wait for daily", n, e, funds)
			}
			list, e := workQuery(days, day, url.Values{"view": {"stocks"}})
			if e != nil {
				t.Fatal(e)
			}
			rows := map[string]obj{}
			for _, r := range list["rows"].([]obj) {
				rows[str(r["code"])] = r
			}
			if got := funds["rows"].([]obj)[0]; got["close"] != rows[b]["close"] || got["pct"] != rows[b]["pct"] {
				t.Fatal("fund quote", got, rows[b])
			}
			board, err := workQuery(days, day, url.Values{"view": {"boards"}, "group": {"industry"}})
			if err != nil {
				t.Fatal(err)
			}
			members, err := workQuery(days, day, url.Values{"view": {"members"}, "board": {"BK1033.DC"}})
			if err != nil {
				t.Fatal(err)
			}
			bucket := board["rows"].([]obj)[0]["quote"].(obj)
			dist := members["distribution"].(obj)
			if board["anchor"] != members["anchor"] || board["quoteVersion"] != members["quoteVersion"] || dist["known"] != 2 || bucket["count"] != 2 || dist["median"] != bucket["memberMedianPct"] || dist["share"] != bucket["share"] {
				t.Fatal(board, members)
			}
			if n == 1 && v["market"].(obj)["median"] != round(num(dist["median"]), 2) {
				t.Fatal("market vs stocks", v["market"], dist)
			}
			t.Log("daily", n, "sampleOnly", v["sampleOnly"], "stocks", rows)
			tab := queryTable(t, "fields=code,price&sort=code&order=asc")
			prices := tab["rows"].([]obj)
			if len(prices) != 2 || prices[0]["price"] != rows[a]["close"] || prices[1]["price"] != rows[b]["close"] {
				t.Fatal("table differs from stocks", n, tab)
			}
			if partial && (tab["mixed"] != (n == 1) || tab["sampleOnly"] != true || prices[1]["priceSource"] != "rt_k" || prices[1]["tradeTime"] != "2000-01-01 14:56:59") || n == 1 && prices[0]["priceSource"] != "daily" || !partial && tab["supplemented"] == true {
				t.Fatal("table closing provenance", n, tab)
			}
			watched, err := query("watch", nil)
			if err != nil || watched.(obj)["rows"].([]obj)[0]["close"] != rows[b]["close"] {
				t.Error("watch lost quote", n, watched, err)
			}
			if len(rows) != 2 || rows[a]["close"] != []float64{10, 11, 11}[n] || rows[b]["close"] != []float64{20, 20, 21}[n] || partial && rows[b]["tradeTime"] != "2000-01-01 14:56:59" {
				t.Error("stock availability", n, rows)
			}
			for _, code := range []string{a, b} {
				c, e := chartPoint(days, day, code, nil)
				if e != nil || c.live != (n == 0 || code == b && partial) || c.live && c.tick.Close != rows[code]["close"] {
					t.Error("chart fallback", n, code, e, c)
				}
			}
			if c, e := chartPoint(days, day, a, url.Values{"asof": {f.at}}); e != nil || c.tick.Close != 10 {
				t.Error("pinned version", e, c)
			}
			if c, e := chartPoint(days, day, a, url.Values{"until": {"15:00"}}); e != nil || c.live || c.anchor == day {
				t.Error("replay", e, c)
			}
			if n == 1 {
				// The symbol-specific history has not caught up to the cross-section.
				for api, fields := range map[string]string{"daily": dailyFields, "daily_basic": "ts_code,trade_date,turnover_rate"} {
					p := params{"ts_code": a, "start_date": firstHistoryDay(day), "end_date": day}
					memo("chart-table:"+api+string(toJSON(p))+fields, time.Minute, func() (table, error) { return table{}, nil })
				}
				c, err := chartPoint(days, day, a, url.Values{"adj": {"raw"}})
				bars, be := c.daily(nil)
				if err != nil || be != nil || len(bars.bars) != 1 || bars.bars[0].RawClose != 11 {
					t.Error("daily fallback", err, be, bars)
				}
			}
			// Even a complete daily file cannot end the independent closing poll.
			writer := quoteFeed{changed: make(chan struct{}), frames: []*frame{f}}
			writer.step()
			state, _ := writer.status()
			if state["error"] == nil || state["indexError"] == nil || state["stockError"] == nil || state["stage"] != "已收盘" {
				t.Error("close poll", n, state)
			}
			time.Sleep(61 * time.Second)
		}
	})
}
