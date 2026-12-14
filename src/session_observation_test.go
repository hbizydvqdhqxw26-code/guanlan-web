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
	if q.version != 2 || part.coverage.Valid != 5577 || part.coverage.BadTime != 1 || part.stats["sampleOnly"] != true || len(part.observed) != 1 || part.observed[0]["total"] != 5577 || first.observed[0]["total"] != 5578 {
		t.Fatal(part.coverage, q.version)
	}
	source.Items[0][2] = "2026-12-14 11:00:00"
	for _, r := range source.Items[1:] {
		r[2] = "2026-12-14 11:01:00"
	}
	gap := publish(table{Items: source.Items[:5577]}, "盘中", "11:01:01")
	if q.version != 3 || gap.coverage.Missing != 1 || gap.coverage.Valid != 5577 || len(gap.observed) != 2 {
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
			b, e := c.aggregateMinutes(in)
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
