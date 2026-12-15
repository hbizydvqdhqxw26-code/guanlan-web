package main

import (
	"bytes"
	"crypto/sha256"
	"errors"
	"fmt"
	studies "guanlanweb/studies"
	"net/url"
	"testing"
	"time"
)

// Follow the same row, aggregate, publication and board paths as rt_k.
// Old source times do not turn unchanged holdings into missing constituents.
func TestTradingSessionObservations(t *testing.T) {
	day := "20261214"
	u := &universe{day: day, listed: map[string]bool{}}
	var source table
	board := map[string]bool{}
	for i := range 5578 {
		code := fmt.Sprintf("%06d.SZ", i)
		u.listed[code] = true
		if i < 109 {
			board[code] = true
		}
		source.Items = append(source.Items, []any{code, code, "2026-12-14 11:00:00", 10., 10., 11., 9., 10., 100., 1000., 0., nil, nil, nil, nil})
	}
	q := quoteFeed{changed: make(chan struct{})}
	publish := func(input table, phase, clock string) *frame {
		t.Helper()
		at, _ := time.ParseInLocation(time.DateTime, iso(day)+" "+clock, sh)
		prev, _ := q.read("")
		var usable table
		cv := u.inspect(input, phase, at, prev, &usable)
		f, e := parseFrame(u, usable, at.Format(time.DateTime))
		if e != nil {
			t.Fatal(e)
		}
		f.coverage = cv
		f.depth = map[string]l1{}
		for _, r := range usable.Items {
			c := str(r[0])
			f.depth[c] = l1{Time: str(r[2]), SourceTime: cv.sourceTimes[c]}
		}
		f.enrich(nil, table{})
		f.digest = sha256.Sum256(toJSON(usable.Items))
		q.finish(f, nil, obj{"date": day, "phase": phase}, time.Second)
		return f
	}
	first := publish(source, "盘中", "11:00:01")
	source.Items[0][2] = "2026-12-14 09:42:12" // genuine regression of this one row
	// The first observation had a different time: a rollback, unlike an
	// unchanged stamp, is not evidence of a new valid trade.
	for _, r := range source.Items[1:] {
		r[2] = "2026-12-14 11:00:08"
	}
	part := publish(source, "盘中", "11:00:09")
	if q.version != 2 || part.coverage.Valid != 5577 || part.coverage.BadTime != 1 || part.stats["sampleOnly"] != true || len(part.observed) != 2 || part.observed[1]["total"] != 5577 || len(first.observed) != 1 || first.observed[0]["total"] != 5578 {
		t.Fatal(part.coverage, q.version)
	}
	source.Items[0][2] = "2026-12-14 11:00:00"
	for _, r := range source.Items[1:] {
		r[2] = "2026-12-14 11:01:00"
	}
	gap := publish(table{Items: source.Items[:5577]}, "盘中", "11:01:01")
	if q.version != 3 || gap.coverage.Missing != 1 || gap.coverage.Valid != 5577 || len(gap.observed) != 3 {
		t.Fatal(gap.coverage)
	}
	for _, r := range source.Items[1:] {
		r[2] = "2026-12-14 11:29:59"
	}
	before := publish(source, "盘中", "11:29:59")
	if before.start != "11:00:00" || before.coverage.Valid != 5578 || before.coverage.BadTime != 0 || q.version != 4 {
		t.Fatal(before.coverage)
	}
	base := toJSON(groupSample(before.sample, board))
	for _, clock := range []string{"11:30:45", "11:31:45", "11:52:42"} {
		for _, r := range source.Items[73:] {
			r[2] = iso(day) + " " + clock
		}
		f := publish(source, "午休", clock)
		if got := toJSON(groupSample(q.frames[0].sample, board)); !bytes.Equal(base, got) || f.coverage.Valid != 5578 || f.end != "11:30:00" || q.version != 5 || len(f.coverage.sourceTimes) != 5578-73 {
			t.Fatal(string(got), f.coverage.Valid, f.end, q.version)
		}
	}
	last, _ := q.read("")
	q.finish(nil, errors.New("rt_k HTTP 502"), obj{"date": day, "phase": "盘中"}, time.Second)
	if got, _ := q.read(""); got != last || q.version != 5 || q.statusLocked()["stale"] != true {
		t.Fatal("failure replaced the last frame")
	}
	for _, r := range source.Items {
		r[2] = "2026-12-14 13:00:08"
	}
	source.Items[0][7] = 11.
	f := publish(source, "盘中", "13:00:08")
	if q.version != 6 || f.stats["up"] != 1 || f.base != nil || q.state["error"] != nil || q.frames[0] != f {
		t.Fatal("new trade not reflected")
	}
}

func TestTodayReplayUsesClippedDaySequence(t *testing.T) {
	sessionClock(t, func(t *testing.T) {
		time.Sleep(4 * time.Hour)
		day, code := today(), "300750.SZ"
		tabs := identitySample(t, day)
		tabs["trade_cal"] = table{Items: [][]any{{"19991231"}, {day}}}
		raw := table{}
		for i, k := range sessionKeys(1, "11:30") {
			price := 100. + float64(i)
			if k > "11:00" {
				price = 99999
			}
			raw.Items = append(raw.Items, []any{code, "1MIN", iso(day) + " " + k + ":00", price, price, price, price, 100., price * 100})
		}
		tabs["rt_min_daily"] = raw
		before := apiAttempts.snapshot()
		full, e := intraday(day, code, "11:30", true)
		if e != nil {
			t.Fatal(e)
		}
		prefix, e := minuteObservation(day, code, "11:00", false, true)
		if e != nil || !bytes.Equal(toJSON(prefix["rows"]), toJSON(full["rows"].([]obj)[:91])) {
			t.Fatal(e, "different prefix")
		}
		c, e := chartPoint([]string{day, "19991231"}, day, code, url.Values{"period": {"D"}, "until": {"11:00"}})
		if e != nil || c.live || c.anchor == day {
			t.Fatal(e, c)
		}
		for _, route := range []string{"minute", "desk"} {
			x, e := query(route, url.Values{"date": {day}, "code": {code}, "until": {"10:53"}, "view": {"minute"}})
			if e != nil || !bytes.Equal(toJSON(x.(obj)["rows"]), toJSON(full["rows"].([]obj)[:84])) {
				t.Fatal(route, e)
			}
		}
		bar, src, e := c.developingBar()
		if e != nil || bar.RawHigh != 190 || bar.RawClose != 190 || bar.RawOpen != 100 || bar.Volume != 91 || bar.Amount != 1319500 || src != "rt_min_daily 11:00" {
			t.Fatal(e, src, bar)
		}
		if n := apiAttempts.snapshot(); n["rt_min_daily"] != before["rt_min_daily"]+1 || n["rt_min"] != before["rt_min"] || n["stk_mins"] != before["stk_mins"] || n["rt_k"] != before["rt_k"] {
			t.Fatal(n, before)
		}
		clipped, err := clipDayBars(raw, code, day, "11:00", "1", func() (table, error) { t.Fatal("replay requested latest"); return table{}, nil })
		if err != nil {
			t.Fatal(err)
		}
		calc := func(in table) []byte {
			b, e := c.aggregateMinutes(minuteFixtureTable(c.day, in))
			if e != nil {
				t.Fatal(e)
			}
			hist := make([]studies.BarInput, 60)
			for i := range hist {
				hist[i] = studies.BarInput{Date: iso(shift(day, i-60)), RawClose: 100. + float64(i)}
			}
			lines, e := studies.Calculate(studies.NewSeriesFromBars(code, append(hist, b)), studies.Parameters{"macd": nil, "ma": nil})
			if e != nil || len(lines) != 2 {
				t.Fatal(e)
			}
			return toJSON(lines)
		}
		raw.Items = raw.Items[:91]
		only, _ := clipDayBars(raw, code, day, "11:00", "1", nil)
		if !bytes.Equal(calc(only), calc(clipped)) {
			t.Fatal("later prints changed indicators")
		}
	})
}

func TestSessionHoldsWithoutBoundaryPrint(t *testing.T) {
	sessionClock(t, func(t *testing.T) {
		day := today()
		tables := identitySample(t, day)
		tables["trade_cal"] = table{Items: [][]any{{"19991231"}, {day}}}
		for _, r := range tables["stock_basicL"].Items {
			r[5] = "19990101"
		}
		tables["daily"] = table{}
		q := quoteFeed{changed: make(chan struct{}), state: obj{}}
		supply := func(stamp string, price float64) {
			rows := [][]any{}
			for _, code := range []string{"000001.SZ", "300750.SZ"} {
				when := stamp
				if code == "000001.SZ" {
					when = "09:25:13"
				} // no subsequent prints
				rows = append(rows, []any{code, code, iso(day) + " " + when, 10., 10., 12., 9., price, 100., 1000., 1., nil, nil, nil, nil})
			}
			rows[0][7] = 10.
			tables["rt_k"] = table{Items: rows}
		}
		start := apiAttempts.snapshot()["rt_k"]
		step := func(clock, phase string, n int64) {
			t.Helper()
			at, _ := time.ParseInLocation(time.DateTime, iso(day)+" "+clock, sh)
			time.Sleep(time.Until(at))
			q.step()
			calls := apiAttempts.snapshot()["rt_k"] - start
			if calls != n || q.state["phase"] != phase {
				t.Fatal(clock, calls, q.state)
			}
		}
		supply("09:29:51", 10)
		step("09:30:07", "盘中", 1)
		if q.version != 1 {
			t.Fatal(q.state)
		}
		supply("11:27:19", 11)
		step("11:29:48", "盘中", 2)
		morning := q.frames[0]
		step("11:30:12", "午休", 3)
		step("11:30:25", "午休", 3)
		step("11:54:23", "午休", 4)
		step("12:10:00", "午休", 4)
		step("12:54:59", "午休", 4)
		step("12:59:51", "午休", 5)
		if q.version != 2 || q.frames[0] != morning || q.statusLocked()["stale"] != false {
			t.Fatal("lost lunch", q.state)
		}
		step("13:00:13", "盘中", 6)
		if q.version != 2 || q.frames[0] != morning {
			t.Fatal("manufactured a trade at reopening")
		}
		supply("13:00:43", 10.2)
		step("13:00:48", "盘中", 7)
		if q.version != 3 || q.frames[0].base != nil || q.frames[0].coverage.Valid != 2 {
			t.Fatal(q.state)
		}
		supply("13:06:55", 10.4)
		step("13:07:01", "盘中", 8)
		same := obj{}
		q.frames[0].changes("000001.SZ", same)
		if same["deltaPct"] != 0.0 || same["deltaSeconds"] != 372 || same["deltaAmount"] != 0.0 {
			t.Fatal("quiet member", same)
		}
		supply("14:56:46", 10.8)
		step("14:58:17", "盘中", 9)
		supply("14:59:49", 10.7)
		step("15:00:12", "已收盘", 10)
		step("15:00:22", "已收盘", 10)
		step("15:06:40", "已收盘", 11)
		step("15:30:00", "已收盘", 11)
		step("16:03:17", "已收盘", 11)
		if q.version != 6 || q.frames[0].end != "14:59:49" || q.statusLocked()["stale"] != false || len(q.tape) != 6 {
			t.Fatal("closing observation lost", q.state)
		}
		t.Logf("phase transition calls=%d versions=%d unchanged=%v", apiAttempts.snapshot()["rt_k"]-start, q.version, same)
	})
}

func TestReplayIsAnUpperBound(t *testing.T) {
	const day = "20261211"
	tables := identitySample(t, day)
	tables["stk_mins"] = table{Items: [][]any{
		{"300750.SZ", "2026-12-11 09:30:00", 201., 201., 201., 201., 100., 20100.},
		{"000001.SZ", "2026-12-11 09:30:00", 10., 10., 10., 10., 100., 1000.},
		{"000001.SZ", "2026-12-11 09:45:00", 11., 11., 11., 11., 100., 1100.},
		{"300750.SZ", "2026-12-11 10:15:00", 230., 230., 230., 230., 100., 23000.},
	}}
	for _, ix := range indices {
		memo("idx"+ix[0]+"20261210", time.Minute, func() ([]obj, error) { return []obj{{"date": "20261210", "close": 100.}}, nil })
		ixBars := tables["idx_mins"]
		for _, v := range []struct {
			clock string
			price float64
		}{{"10:06", 101}, {"10:08", 110}} {
			ixBars.Items = append(ixBars.Items, []any{ix[0], iso(day) + " " + v.clock + ":00", nil, nil, nil, v.price, nil, nil})
		}
		tables["idx_mins"] = ixBars
	}
	dates := []string{day, "20261210"}
	v, e := observe(dates, day, url.Values{"until": {"10:07"}})
	if e != nil || v["cutoff"] != "10:07" || v["end"] != "09:45:00" || v["sampleOnly"] != true {
		t.Fatal(e, v)
	}
	s := v["market"].(obj)
	if s["total"] != 1 || s["up"] != 1 {
		t.Fatal(s)
	}
	ind := v["indices"].([]obj)[0]
	if ind["time"] != "10:06" || ind["close"] != 101. {
		t.Fatal(ind)
	}
	f, e := replayFrame(day, "20261210", "10:07")
	if e != nil || f.base == nil || f.base.clock != "09:30:00" {
		t.Fatal("missing reference", e)
	}
	if !f.carried["300750.SZ"].retained {
		t.Fatal("missing retained quote")
	}
	for _, q := range f.displayRows() {
		if q.Code == "300750.SZ" && (q.Close != 201 || q.Amount != 0 || q.Shares != 0 || q.barThrough != "2026-12-11 09:30:00" || q.rawMinute != "") {
			t.Fatal(q)
		}
	}
	t.Logf("cutoff=%v market=%v index=%v total=%v", v["cutoff"], v["end"], ind["time"], s["total"])
}

func TestAsynchronousIndexAndObservationTimes(t *testing.T) {
	day := "20261214"
	d, _ := time.ParseInLocation(time.DateTime, "2026-12-14 10:18:17", sh)
	rows := table{Items: [][]any{{"000001.SH", "2026-12-14 10:15:49", 99., 100., 112.}, {"399106.SZ", "2026-12-14 10:18:15", 10., 11., 30.}}}
	rows.Fields = []string{"ts_code", "trade_time", "pre_close", "close", "amount"}
	accepted, _ := checkIndex(rows, day, "盘中", d)
	a := indexAmount(accepted, day)
	if a["today"] != 142. || a["shAt"] != "10:15:49" || a["szAt"] != "10:18:15" {
		t.Fatal(a)
	}
	q := quoteFeed{changed: make(chan struct{})}
	for i, tm := range []string{"11:07:03", "11:07:16", "11:07:59", "11:12:12", "13:00:31"} {
		f := sampleFrame(tm, byte(i+1))
		f.at = iso(f.date) + " " + tm + ".875"
		q.finish(f, nil, obj{}, time.Second)
		if len(f.observed) != i+1 || f.observed[i]["sampledAt"] != f.at || f.observed[i]["time"] != tm {
			t.Fatal(f.observed)
		}
	}
	if q.frames[0].base != nil || len(q.frames[1].observed) != 4 || len(q.tape) != 5 {
		t.Fatal("crossed sessions or mutated the past")
	}
}
