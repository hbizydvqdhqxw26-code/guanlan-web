package main

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"testing"
	"time"

	studies "guanlanweb/studies"
)

// Drive public handlers through the same published day as the UI. The daily
// quote and labels are already available. Start counting after asset import.
func TestConsumerHistoryLedger(t *testing.T) {
	p, w := sectionFixture(t, "")
	day, c := w.day, w.code
	memo("calendar"+sessionDate(now()), time.Hour, func() ([]string, error) { return append([]string{"20261214"}, sectionDays...), nil })
	memo("day"+day, time.Hour, func() (*dayData, error) {
		return &dayData{identity: p.identity, Rows: p.rows, ByCode: map[string]int{c: 0}, Summary: p.stats}, nil
	})
	memo("historicalNames"+day, time.Hour, func() (map[string]string, error) { return map[string]string{c: "B"}, nil })
	startLines := studies.LineBuilds()
	before, decoded, sections := netCalls.Load(), historyBlockReads.Load(), sectionBuilds.Load()
	get := func(route string, params url.Values) obj {
		t.Helper()
		params.Set("date", day)
		res := httptest.NewRecorder()
		api(res, httptest.NewRequest("GET", "http://local/api/"+route+"?"+params.Encode(), nil))
		var out obj
		if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &out) != nil || out["historyError"] != nil {
			t.Fatal(route, res.Code, res.Body.String()[:min(300, res.Body.Len())])
		}
		return out
	}
	log := func(stage string) {
		t.Logf("%s provider=%d decoded=%d sections=%d lines=%d", stage, netCalls.Load()-before, historyBlockReads.Load()-decoded, sectionBuilds.Load()-sections, studies.LineBuilds()-startLines)
	}
	log("ready")
	for _, period := range []string{"D", "W", "M"} {
		args := url.Values{"code": {c}, "period": {period}, "adj": {"qfq"}, "view": {"kline"}}
		desk := get("desk", args)
		args.Del("view")
		chart := get("chart", args)
		bars := chart["bars"].([]any)
		other := desk["bars"].([]any)
		if len(bars) == 0 || len(other) != len(bars) || bars[len(bars)-1].(map[string]any)["close"] != 103.75 || other[len(other)-1].(map[string]any)["close"] != 103.75 {
			t.Fatal(period, len(bars), len(other))
		}
		log(period)
	}
	args := url.Values{"view": {"table"}, "fields": {"code,price,volume_ratio_rt,fx1,fx2,fx3"}, "formulas": {`[{"id":"fx1","expr":"ma(close,30)","kind":"number"},{"id":"fx2","expr":"macd_dif()","kind":"number"},{"id":"fx3","expr":"kdj_k()","kind":"number"}]`}}
	beforeScreen := studies.LineBuilds()
	var first string
	for _, scope := range []string{"", c} {
		if scope != "" {
			args.Set("codes", scope)
		}
		v := get("screen", args)
		row := v["rows"].([]any)[0].(map[string]any)
		if row["price"] != 103.75 || row["volume_ratio_rt"] != 1. || row["fx1"] != 89.25 || row["fx2"] == nil || row["fx3"] == nil {
			t.Fatal(row)
		}
		if first != "" && first != str(v["pageId"]) {
			t.Fatal("same projected rows changed")
		}
		first = str(v["pageId"])
		log("screen/" + scope)
	}
	if studies.LineBuilds() != beforeScreen {
		t.Fatal("screen recomputed an identical MA, MACD or KDJ")
	}
	if netCalls.Load() != before || historyBlockReads.Load() != decoded+1 || sectionBuilds.Load() != sections+1 {
		t.Fatal("unexpected physical work", netCalls.Load()-before, historyBlockReads.Load()-decoded, sectionBuilds.Load()-sections)
	}
}

func TestConsumerMinuteLedger(t *testing.T) {
	src, _ := minuteFixture(t)
	k := assetKey
	const end = "09:59"
	bars := [][]any{}
	for _, clock := range sessionKeys(1, end) {
		bars = append(bars, minuteBar(clock, 10, 100., 1000.))
	}
	src.respond = func(api string, p params) (table, error) {
		if api != "stk_mins" || p["ts_code"] != k.code || p["freq"] != "1min" {
			return table{}, fmt.Errorf("unexpected request %s", api)
		}
		return table{Items: bars}, nil
	}
	writes, calcs := minuteWrites.Load(), minuteCalculations.Load()
	for range 2 {
		m, e := intraday(k.day, k.code, end, false)
		if e != nil || m["minuteClose"] != 10. || m["rows"].([]obj)[29]["avg"] != 10. {
			t.Fatal("minute", e)
		}
		w := chartWindow{day: k.day, code: k.code, period: "1", until: end}
		chart, e := w.series()
		if e != nil || len(chart.bars) != 30 {
			t.Fatal("chart", e)
		}
		peers, e := peerMinutes(&frame{date: k.day}, end, []string{k.code})
		if e != nil || len(peers["items"].([]obj)[0]["points"].([]obj)) != 30 {
			t.Fatal("peers", e)
		}
		proc, e := marketProcess(k.day, end, 1, table{}, nil)
		if e != nil || len(proc.Last) != 1 || proc.Last[0].Amount != 30000 || proc.Last[0].average != 10 || len(proc.Previous) != 1 || proc.Previous[0].Amount != 29000 {
			t.Fatal("market", e)
		}
		raw, _, e := readMinuteDay(k.code, k.day, end, false, false)
		d, err := w.aggregateMinutes(raw)
		if e != nil || err != nil || d.Amount != 30000 || d.Volume != 30 {
			t.Fatal(e, err)
		}
	}
	t.Logf("provider=%d commits=%d cumulative=%d", len(src.calls), minuteWrites.Load()-writes, minuteCalculations.Load()-calcs)
	if len(src.calls) != 1 || minuteWrites.Load() != writes+1 || minuteCalculations.Load() != calcs+1 {
		t.Fatal("repeated raw minute work")
	}
}

// The source label must reflect only the visible prefix, even when the full
// immutable day already contains a later official repair.
func TestMinuteProjectionSources(t *testing.T) {
	k := assetKey
	day := &minuteDay{minuteFile: minuteFile{Bars: map[string]minuteRecord{}}}
	first, second := minuteBar("09:30", 10, 100., 1000.), minuteBar("09:31", 11, 100., 1100.)
	mixed, partial := k.merge(day, [][]any{first, second, second, second, {}}, false, "live")
	if !partial || len(mixed.Bars) != 1 {
		t.Fatal("ambiguous minute accepted")
	}
	mixed, partial = k.merge(mixed, [][]any{second}, true, "official")
	if partial {
		t.Fatal("unexpected rejection")
	}
	for _, end := range []string{"09:31", "09:30", "09:31"} {
		data, label := k.view(mixed, end)
		if end == "09:30" && (label != "rt_min_daily" || len(data.Items) != 1 || data.totals[end].average != 10) ||
			end == "09:31" && (label != "rt_min_daily + stk_mins" || len(data.Items) != 2 || data.totals[end].average != 10.5) {
			t.Fatal(end, label, data)
		}
	}
}

// With an empty store the scan needs the same raw range as the chart.
// Feed a deliberately different closing row. Only the pinned head may win.
func TestRangeBarsConsumers(t *testing.T) {
	src, _ := minuteFixture(t)
	k := assetKey
	dates := []string{k.day, "20261210"}
	w := chartWindow{day: k.day, anchor: k.day, previous: dates[1], code: k.code, period: "101", adjust: "qfq"}
	src.respond = func(api string, p params) (table, error) {
		if p["ts_code"] != k.code || p["end_date"] != k.day {
			return table{}, fmt.Errorf("unexpected range %v", p)
		}
		switch api {
		case "daily":
			return table{Items: [][]any{{k.code, k.day, 22., 23., 20., 22., 20., nil, 120., 1200.}, {k.code, dates[1], 19., 21., 18., 20., 19., nil, 100., 900.}}}, nil
		case "adj_factor":
			return table{Items: [][]any{{k.code, k.day, 2.}, {k.code, dates[1], 1.}}}, nil
		case "daily_basic":
			return table{Items: [][]any{{k.code, k.day, 1.2}}}, nil
		}
		return table{}, fmt.Errorf("unexpected %s", api)
	}
	plan := scanPlan{full: true, prices: true}
	row := &securityRow{date: k.day, quote: quote{Code: k.code, Close: 12, Prev: 10}}
	h, e := plan.load(dates, w, []*securityRow{row}, map[string]bool{})
	if e != nil || len(src.calls) != 2 || len(h[k.code]) != 2 || h[k.code][0].close != 12 || h[k.code][1].factor != 1 {
		t.Fatal(e, h, src.calls)
	}
	for _, period := range []string{"102", "103", "101"} {
		w.period = period
		v, e := w.series()
		if e != nil || len(v.bars) == 0 || v.bars[len(v.bars)-1].Close != 22 {
			t.Fatal(period, e, v.bars)
		}
		if period != "101" && len(src.calls) != 2 {
			t.Fatal("aggregate requested daily-only fields", src.calls)
		}
		if period == "101" && (len(src.calls) != 3 || v.bars[0].Close != 10 || v.bars[1].Turnover != 1.2) {
			t.Fatal("daily inputs", src.calls, v.bars)
		}
	}
}

// Run the same immutable range across a 256-row boundary. The 20,800-row
// segment exercises ReadAt, while the single-symbol segment is memory-backed.
func TestHistoryBlockLedger(t *testing.T) {
	for _, symbols := range []int{1, 40} {
		t.Run(fmt.Sprint(symbols), func(t *testing.T) {
			historyFixture(t)
			root := filepath.Join(dir, historyFolder)
			if err := os.MkdirAll(root, 0700); err != nil {
				t.Fatal(err)
			}
			var days []uint32
			var points []dailyPoint
			for i := range 520 {
				day := dateID(shift("20260101", i-600))
				days = append(days, day)
				pt := emptyPoint(day)
				pt.V[histClose] = float64(i + 1)
				points = append(points, pt)
			}
			rows := map[string][]dailyPoint{}
			for i := range symbols {
				rows[fmt.Sprintf("%06d.SZ", i+1)] = points
			}
			seg, e := publishSegment(root, rows, nil)
			if e != nil {
				t.Fatal(e)
			}
			idx := historyIndex{Version: 1, Calendar: days, Segments: []historySegment{seg}}
			if err := writeAtomicFile(filepath.Join(root, "index.json"), toJSON(idx)); err != nil {
				t.Fatal(err)
			}
			book, e := openHistory()
			if e != nil || book == nil {
				t.Fatal(e)
			}
			if f := book.files[0].file; f != nil {
				defer f.Close()
			}
			if (book.files[0].file != nil) != (symbols == 40) {
				t.Fatal("unexpected storage")
			}
			before := historyBlockReads.Load()
			for range 3 {
				got, e := book.points("000001.SZ", days[255], days[256])
				if e != nil || len(got) != 2 || got[0].V[histClose] != 256 || got[1].V[histClose] != 257 {
					t.Fatal(e, got)
				}
				got[0].V[histClose] = -1
			}
			if n := historyBlockReads.Load() - before; n != 2 {
				t.Fatalf("decoded %d blocks", n)
			}
		})
	}
}
