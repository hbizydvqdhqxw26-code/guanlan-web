package main

import (
	"bytes"
	"fmt"
	"net/url"
	"os"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestMemberBands(t *testing.T) {
	rows := []obj{{"change_pct": -7.01}, {"change_pct": -7.0}, {"change_pct": -3.0}, {"change_pct": 0.0}, {"change_pct": 3.0}, {"change_pct": 7.0}, {"change_pct": 7.01}, {}}
	d := memberDistribution(rows)
	if d["bins"] != [7]int{1, 1, 1, 1, 1, 1, 1} || d["missing"] != 1 || d["median"] != 0.0 || rows[7]["band"] != nil {
		t.Fatal(d)
	}
	for i, r := range rows[:7] {
		if r["band"] != i {
			t.Fatal(i, r)
		}
	}
	if memberDistribution(nil)["median"] != nil {
		t.Error("empty is not flat")
	}
}

func TestDeskAsOf(t *testing.T) {
	cfg := os.Getenv("OBSERVE_CONFIG")
	if cfg == "" {
		t.Skip("real Tushare")
	}
	if err := configure(cfg); err != nil {
		t.Fatal(err)
	}
	orig := dir
	defer func() { dir = orig }()
	dir = "../output/data"
	dates := []string{"20261211", "20261210", "20261209"}
	at := func(view, code, board string) obj {
		p := url.Values{"view": {view}, "until": {"11:00"}}
		if code != "" {
			p.Set("code", code)
		}
		if board != "" {
			p.Set("board", board)
		}
		d, e := workQuery(dates, dates[0], p)
		if e != nil {
			t.Fatal(view, e)
		}
		if d["date"] != dates[0] || d["anchor"] != dates[1] || d["cutoff"] != "11:00" {
			t.Fatalf("%s wrong frame", view)
		}
		return d
	}
	d := at("members", "", "BK1033.DC")
	rows := d["packet"].(obj)["data"].(obj)["rows"].([]obj)
	if len(rows) < 50 || d["sectorPct"] != nil {
		t.Fatal("unexpected morning membership or final board price")
	}
	sum := 0
	for _, n := range d["distribution"].(obj)["bins"].([7]int) {
		sum += n
	}
	if sum != len(rows) {
		t.Fatal("unreconciled buckets")
	}
	for _, r := range rows {
		if rate, _ := r["turnover_rate"].(*float64); r["main_net"] != nil || rate != nil {
			t.Fatal("closing flow or turnover leaked")
		}
	}
	for _, code := range []string{"300750.SZ", "000001.SH"} {
		daily := at("kline", code, "")["bars"].([]obj)
		if len(daily) == 0 || daily[len(daily)-1]["date"] != dates[0] || daily[len(daily)-1]["unfinished"] != true {
			t.Fatal("incomplete daily candle", code)
		}
		minutes := at("minute", code, "")["rows"].([]obj)
		if len(minutes) != 0 && daily[len(daily)-1]["close"] != minutes[len(minutes)-1]["close"] {
			t.Fatal("desk mismatch", code, daily[len(daily)-1])
		}
		if len(minutes) != 91 || minutes[len(minutes)-1]["time"] != "11:00" {
			t.Fatal(code, len(minutes))
		}
		t.Logf("%s morning points=%d last=%v candles=%d last=%s", code, len(minutes), minutes[90]["close"], len(daily), daily[len(daily)-1]["date"])
	}
	if _, e := workQuery(dates, dates[0], url.Values{"view": {"stocks"}, "until": {"11:01"}}); e == nil {
		t.Fatal("unsupported instant")
	}
	if _, e := workQuery(dates, dates[0], url.Values{"view": {"stocks"}, "until": {"11:00"}, "asof": {"bad"}}); e == nil {
		t.Fatal("mixed frames")
	}
}

func TestColdMinuteWindows(t *testing.T) {
	cfg := os.Getenv("OBSERVE_CONFIG")
	if cfg == "" || os.Getenv("VERIFY_MINUTES_NETWORK") != "1" {
		t.Skip("explicit cold network verification only")
	}
	if err := configure(cfg); err != nil {
		t.Fatal(err)
	}
	orig := dir
	defer func() { dir = orig }()
	dir = "../output/data"
	const day, prev = "20261211", "20261210"
	bands, e := priceBands(day)
	if e != nil {
		t.Fatal(e)
	}
	p, e := limitList(prev)
	if e != nil {
		t.Fatal(e)
	}
	baseline, e := dayFor(day)
	if e != nil {
		t.Fatal(e)
	}
	for _, end := range []string{"11:00", "15:00"} {
		dir = t.TempDir()
		before := apiAttempts.snapshot()["stk_mins"]
		start := time.Now()
		r, e := marketProcess(day, end, 15, bands, p["zt"], false, processResult{})
		if e != nil {
			t.Fatal(e)
		}
		elapsed := time.Since(start)
		calls := apiAttempts.snapshot()["stk_mins"] - before
		files, err := os.ReadDir(dir)
		if err != nil {
			t.Fatal(err)
		}
		var compressed int64
		for _, file := range files {
			s, e := file.Info()
			if e != nil {
				t.Fatal(e)
			}
			compressed += s.Size()
		}
		start = time.Now()
		again, e := marketProcess(day, end, 15, bands, p["zt"], false, processResult{})
		if e != nil {
			t.Fatal(e)
		}
		warm := time.Since(start)
		if !bytes.Equal(toJSON(r), toJSON(again)) || apiAttempts.snapshot()["stk_mins"] != before+calls {
			t.Fatal("cache mismatch")
		}
		slots := sessionKeys(15, end)
		t.Logf("%s requested=%d returned=%d missing=%d slots=%d maxCodes=%d batches=%d bars=%d Tushare=%d cold=%v raw-cache=%v cacheBytes=%d", end, r.Requested, r.Returned, r.Requested-r.Returned, len(slots), batchSize(len(slots)), r.Batches, r.BarCount, calls, elapsed, warm, compressed)
		if r.BarCount != len(slots)*r.Returned || r.Returned != 5583 || len(files) != r.Batches {
			t.Fatal("bad grid")
		}
		if end == "11:00" {
			continue
		}
		closes := map[string]float64{}
		for _, pt := range r.Last {
			closes[pt.Code] = pt.Close
		}
		var diff []string
		for _, q := range baseline.Rows {
			if _, ok := closes[q.Code]; !ok {
				t.Fatal("missing active", q.Code)
			}
			if closes[q.Code] != q.Close {
				diff = append(diff, q.Code)
			}
		}
		slices.Sort(diff)
		if len(diff) != 263 {
			t.Fatal("recheck whether provider revised prices", len(diff))
		}
		for _, code := range diff {
			if !strings.HasSuffix(code, ".BJ") {
				t.Fatal("other venue", code)
			}
		}
		for _, step := range []int{1, 5, 15} {
			end := fmt.Sprintf("15:%02d", step)
			v, e := ts("stk_mins", params{"ts_code": strings.Join(diff, ","), "freq": fmt.Sprint(step) + "min", "start_date": "2026-12-11 14:56:00", "end_date": "2026-12-11 " + end + ":00"}, "ts_code,trade_time,close,vol", 0)
			if e != nil {
				t.Fatal(e)
			}
			matched, prior := map[string]bool{}, map[string]bool{}
			for _, bar := range v.Items {
				c := str(bar[0])
				k := str(bar[1])[11:16]
				q := baseline.Rows[baseline.ByCode[c]]
				if k == "15:00" && num(bar[2]) == closes[c] && (step != 1 || num(bar[3]) == 0) {
					prior[c] = true
				}
				if k == end && num(bar[2]) == q.Close && num(bar[3]) > 0 {
					matched[c] = true
				}
			}
			t.Logf("%dmin 15:00 matches original minute=%d next %s nonzero volume matches daily=%d", step, len(prior), end, len(matched))
			if len(prior) != len(diff) || len(matched) != len(diff) {
				t.Fatal("closing data changed")
			}
		}
	}
}
