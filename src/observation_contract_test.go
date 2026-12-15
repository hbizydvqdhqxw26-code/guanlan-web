package main

import (
	"bytes"
	studies "guanlanweb/studies"
	"io"
	"math"
	"net/http"
	"net/url"
	"testing"
	"time"
)

const stockA = "000001.SZ"
const stockB = "300750.SZ"

func liveFixture(t *testing.T) (identityTables, *quoteFeed) {
	d := today()
	tables := identitySample(t, d)
	tables["trade_cal"] = table{Items: [][]any{{"19991231"}, {d}}}
	for _, row := range tables["stock_basicL"].Items {
		row[5] = "19990101"
	}
	at, _ := time.ParseInLocation(time.DateTime, iso(d)+" 10:20:00", sh)
	time.Sleep(time.Until(at))
	return tables, &quoteFeed{state: obj{}, changed: make(chan struct{})}
}
func stockInput(c, tm string, price float64, high any) []any {
	ref := 10.
	if c == stockB {
		ref = 200.
	}
	return []any{c, c, iso(today()) + " " + tm, ref, price, high, price, price, 100., 100 * price, 1., nil, nil, nil, nil}
}

func TestG01IndividualObservation(t *testing.T) {
	sessionClock(t, func(t *testing.T) {
		tables, q := liveFixture(t)
		next := func(rows ...[]any) *frame {
			t.Helper()
			time.Sleep(time.Second)
			tables["rt_k"] = table{Items: rows}
			q.step()
			f, err := q.read("")
			if err != nil {
				t.Fatal(err, q.state)
			}
			return f
		}
		first := next(stockInput(stockA, "10:15:00", 10.7, 11.), stockInput(stockB, "10:10:00", 200, 201.))
		second := next(stockInput(stockB, "10:12:00", 202, 202.))
		if first == second || len(second.rows) != 1 || second.rows[0].Close != 202 || second.stats["total"] != 1 || second.stats["sampleOnly"] != true {
			t.Fatal("current sample", second.stats, q.state)
		}
		if _, ok := second.sample.rows[stockA]; ok {
			t.Fatal("stale stock was counted")
		}
		for _, f := range []*frame{second, next(stockInput(stockA, "10:14:00", 10.4, 10.4), stockInput(stockB, "10:13:00", 203, 203.))} {
			a := f.dayBar(stockA)
			if a["close"] != 10.7 || a["sourceTime"] != iso(today())+" 10:15:00" || a["updated"] != false || a["touched"] != true || a["observedAt"] != first.dayBar(stockA)["observedAt"] || a["observedAt"] == nil {
				t.Fatal("last observation", a)
			}
			if len(f.rows) != 1 || f.sent["zbCount"] != 0 {
				t.Fatal("stale pool", f.sent)
			}
		}
		old, state := stream.frames, stream.state
		stream.frames, stream.state = q.frames, q.state
		defer func() { stream.frames, stream.state = old, state }()
		args := url.Values{"view": {"table"}, "fields": {"code,price,change_pct,is_zt,is_dt,touched,opened"}, "sort": {"price"}, "order": {"asc"}, "asof": {second.at}}
		dates := []string{today(), "19991231"}
		result, err := screenTable(dates, today(), args)
		if err != nil {
			t.Fatal(err)
		}
		rows := result["rows"].([]obj)
		if len(rows) != 2 || rows[0]["code"] != stockB || rows[1]["price"] != 10.7 || rows[1]["updated"] != false || rows[1]["touched"] != true || rows[1]["opened"] != nil || rows[1]["is_zt"] != nil {
			t.Fatal(rows)
		}
		args.Set("minprice", "1")
		result, err = screenTable(dates, today(), args)
		if err != nil || result["count"] != 1 || result["unknown"] != 1 {
			t.Fatal("stale item passed current filter", result, err)
		}
		current := next(stockInput(stockA, "10:15:00", 10.8, nil), stockInput(stockB, "10:14:00", 204, 204.))
		if bar := current.dayBar(stockA); bar["close"] != 10.8 || bar["high"] != nil || bar["touched"] != true || current.sent["zbCount"] != 1 {
			t.Fatal(bar, current.sent)
		}
		if first.dayBar(stockA)["close"] != 10.7 || first.dayBar(stockA)["updated"] != true {
			t.Fatal("mutated earlier publication")
		}
	})
}

func TestG02PartialFields(t *testing.T) {
	sessionClock(t, func(t *testing.T) {
		liveFixture(t)
		u := universe{day: today(), listed: map[string]bool{stockA: true}}
		for _, high := range []any{nil, 0., -1., "bad", 9.99} {
			for _, ref := range []any{nil, 10.} {
				a := stockInput(stockA, "10:15:00", 10, high)
				a[3] = ref
				var kept table
				cv := u.inspect(table{Items: [][]any{a, stockInput(stockB, "10:10:00", 10, 11.)}}, "盘中", now(), nil, &kept)
				if cv.Valid != 1 || cv.Unknown != 1 || len(kept.Items) != 1 || kept.Items[0][5] != nil || a[5] != high {
					t.Fatal(high, cv, kept)
				}
				f, err := parseFrame(&u, kept, now().Format(time.DateTime))
				if err != nil {
					t.Fatal(err)
				}
				v := f.rows[0].view()
				if v["close"] != 10. || v["high"] != nil || v["low"] != 10. || v["amplitude"] != nil || (v["pct"] == nil) != (ref == nil) || ref != nil && v["pct"] != 0. {
					t.Fatal(v)
				}
			}
		}
	})
}

// Hold only the selected endpoint. The rest of the producer must remain readable.
type delayedSource struct {
	identityTables
	name string
	gate chan struct{}
}

func (d delayedSource) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.Method == "GET" {
		return d.identityTables.RoundTrip(r)
	}
	b, _ := io.ReadAll(r.Body)
	r.Body.Close()
	r.Body = io.NopCloser(bytes.NewReader(b))
	if bytes.Contains(b, []byte("\""+d.name+"\"")) {
		<-d.gate
	}
	return d.identityTables.RoundTrip(r)
}
func TestG03IndependentArrival(t *testing.T) {
	for _, name := range []string{"stk_limit", "rt_idx_k", "rt_k", "stock_st", "stk_premarket", "limit_list_d"} {
		t.Run(name, func(t *testing.T) {
			sessionClock(t, func(t *testing.T) {
				tables, q := liveFixture(t)
				tables["rt_k"] = table{Items: [][]any{stockInput(stockA, "10:15:00", 10.7, 11.), stockInput(stockB, "10:10:00", 200, 201.)}}
				tables["stock_st"] = table{Items: [][]any{{stockB, today()}}}
				tables["stk_premarket"] = table{Items: [][]any{{stockA, today(), 12., 8.}}}
				tables["limit_list_d"] = table{Items: [][]any{{"19991231", stockA, "A", 1., 3., nil, "93200", nil, 1., 1., "U"}}}
				tables["rt_idx_k"] = table{Items: [][]any{{"000001.SH", iso(today()) + " 10:16:00", 3000., 3050., 100.}}}
				gate := make(chan struct{})
				client.Transport = delayedSource{tables, name, gate}
				done := make(chan struct{})
				go func() { q.step(); close(done) }()
				time.Sleep(100 * time.Millisecond)
				before, e := q.read("")
				close(gate)
				<-done
				after, err := q.read("")
				if err != nil || e != nil || before == after {
					t.Fatal("waiting for "+name, e, err, q.state)
				}
				if name == "rt_k" {
					if len(before.index) != 1 || len(before.rows) != 0 {
						t.Fatal("index blocked", before.index)
					}
				} else if before.dayBar(stockA)["close"] != 10.7 || before.dayBar(stockA)["observedAt"] != after.dayBar(stockA)["observedAt"] {
					t.Fatal("stock blocked or redated", before.dayBar(stockA))
				}
				if name == "stk_limit" && before.sent["zbCount"] != nil {
					t.Fatal("rewrote earlier version", before.sent)
				}
				switch name {
				case "stock_st":
					if before.sent["stIncomplete"] != true || after.sent["stIncomplete"] != nil || after.limitCoverage != 1 {
						t.Fatal(before.sent, after.sent)
					}
				case "stk_premarket":
					if before.dayBar(stockA)["floatShares"] != nil || after.dayBar(stockA)["floatShares"] != 80000. {
						t.Fatal(before.dayBar(stockA), after.dayBar(stockA))
					}
				case "limit_list_d":
					if before.sent["yztCount"] != nil || after.sent["yztCount"] != 1 {
						t.Fatal(before.sent, after.sent)
					}
				}
				if name != "rt_k" && (len(before.observed) != 1 || before.observed[0]["sampledAt"] != after.observed[0]["sampledAt"]) {
					t.Fatal("changed observation time")
				}
				if len(after.index) != 1 || after.sent["zbCount"] != 1 || len(q.tape) != 1 || before.at == after.at {
					t.Fatal(after.index, after.sent, q.tape)
				}
				if old, err := q.read(before.at); err != nil || old != before {
					t.Fatal("unpinned")
				}
			})
		})
	}
}

func TestG04MissingEvidence(t *testing.T) {
	if e := (quote{High: 11}).events(11, 9, false); e.upper != nil || e.lower != nil || e.touched != true || e.opened != nil {
		t.Fatal(e)
	}
	s := &minuteState{ref: 10, up: 11, down: 9}
	s.gap()
	state := map[string]*minuteState{stockA: s}
	p := processTestInterval("10:00", map[string]minutePoint{stockA: {Close: 10.8, High: 10.9, Amount: 1080}}, state, 0)
	if p["touched"] != nil || p["offHigh"] != nil || p["atUp"] != 0 {
		t.Fatal(p)
	}
}

func TestG04EventConsumers(t *testing.T) {
	const day = "20261211"
	cases := []struct {
		name                       string
		last, high, seen, up, down float64
		retained, free             bool
		want                       priceEvent
	}{
		{"hit without high", 11, 0, 0, 11, 9, false, false, priceEvent{true, false, true, false}},
		{"known touch", 10.8, 0, 11, 11, 9, false, false, priceEvent{false, false, true, true}},
		{"complete below", 10.8, 10.9, 0, 11, 9, false, false, priceEvent{false, false, false, false}},
		{"partial below", 10.8, 0, 10.9, 11, 9, false, false, priceEvent{false, false, nil, nil}},
		{"missing current", 0, 0, 11, 11, 9, false, false, priceEvent{nil, nil, true, nil}},
		{"absent this round", 11, 11, 11, 11, 9, true, false, priceEvent{nil, nil, true, nil}},
		{"down after hit", 9, 11, 11, 11, 9, false, false, priceEvent{false, true, true, true}},
		{"unbounded", 10.8, 10.9, 0, 99999.99, 0, false, true, priceEvent{false, false, false, false}},
		{"missing limit", 10.8, 11, 11, 0, 0, false, false, priceEvent{}},
		{"conflicting limit", 10.8, 11, 11, 10.9, 9, false, false, priceEvent{}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			bands := table{Items: [][]any{{stockA, day, 10., tc.up, tc.down}}}
			raw := quote{Code: stockA, Close: tc.last, High: tc.high, seenHigh: tc.seen, retained: tc.retained}
			for _, replay := range []bool{false, true} {
				v := raw
				if replay {
					pt := minutePoint{Code: stockA, Close: tc.last, High: max(tc.high, tc.seen, tc.last), MissingHigh: tc.high == 0}
					v = pt.prices()
					v.retained = tc.retained
				}
				u := &universe{day: day, bands: bands, listed: map[string]bool{stockA: true}}
				f := &frame{date: day, identity: u, rows: []quote{v}, st: map[string]bool{}, replay: replay}
				f.enrich(nil, bands)
				facts, err := (&deskObservation{frame: f, anchor: "20261210"}).section()
				if err != nil {
					t.Fatal(err)
				}
				row := facts.row(stockA)
				facts.attachMarket(nil, tableRequest{fields: []string{"is_zt", "is_dt", "touched", "opened"}}, []*securityRow{row}, obj{})
				got := priceEvent{row.value("is_zt"), row.value("is_dt"), row.value("touched"), row.value("opened")}
				if got != tc.want {
					t.Fatal(replay, got, tc.want)
				}
				if tc.free || tc.want.upper == nil {
					if f.limitCoverage != 0 || f.sent["ztCount"] != nil || f.sent["zbCount"] != nil {
						t.Fatal("no eligible price", f.sent)
					}
				} else {
					for field, want := range map[string]any{"ztCount": tc.want.upper, "dtCount": tc.want.lower, "zbCount": tc.want.opened} {
						if f.sent[field] != eventCount(want) {
							t.Fatal(replay, field, f.sent, want)
						}
					}
				}
			}
			if tc.last > 0 && !tc.retained && !tc.free {
				q := &minuteState{ref: 10, up: tc.up, down: tc.down, minutePoint: minutePoint{High: tc.seen}}
				result := processTestInterval("10:15", map[string]minutePoint{stockA: {Close: tc.last, High: tc.high, Amount: 1000}}, map[string]*minuteState{stockA: q}, 0)
				for field, want := range map[string]any{"atUp": tc.want.upper, "atDown": tc.want.lower, "touched": tc.want.touched, "offHigh": tc.want.opened} {
					if result[field] != eventCount(want) {
						t.Fatal(field, result, want)
					}
				}
			}
		})
	}
}
func eventCount(v any) any {
	if v == nil {
		return nil
	}
	if v == true {
		return 1
	}
	return 0
}

func TestG01EvidenceWithoutLastAndDayBoundary(t *testing.T) {
	sessionClock(t, func(t *testing.T) {
		tables, q := liveFixture(t)
		next := func(a []any, tm string) *frame {
			t.Helper()
			time.Sleep(time.Second)
			rows := [][]any{stockInput(stockB, tm, 200, 201.)}
			if a != nil {
				rows = append(rows, a)
			}
			tables["rt_k"] = table{Items: rows}
			q.step()
			f, err := q.read("")
			if err != nil {
				t.Fatal(err)
			}
			return f
		}
		a := stockInput(stockA, "10:05:00", 10.7, 11.)
		a[7], a[13] = nil, 10.2
		first := next(a, "10:05:00")
		if first.dayBar(stockA) != nil || first.depth[stockA].Ask != 10.2 || first.carried[stockA].seenHigh != 11. || first.coverage.untradedRefs[stockA] != 10. || first.stats["total"] != 1 {
			t.Fatal(first.stats, first.depth)
		}
		next(nil, "10:06:00")
		fresh := next(stockInput(stockA, "10:07:00", 10.8, nil), "10:07:00")
		if fresh.dayBar(stockA)["touched"] != true || fresh.sent["zbCount"] != 1 {
			t.Fatal(fresh.dayBar(stockA))
		}
		// Even if the earlier maximum is known, a later partial update
		// must not silently reduce the peak used by drawdown filters.
		correction := next(stockInput(stockA, "10:08:00", 10.8, 10.9), "10:08:00")
		if correction.dayBar(stockA)["high"] != nil || correction.dayBar(stockA)["touched"] != true {
			t.Fatal(correction.dayBar(stockA))
		}
		other := &frame{date: shift(today(), 1), rows: []quote{{Code: stockA, Close: 10.8}}, depth: map[string]l1{}, identity: fresh.identity}
		other.retain(correction)
		if len(other.carried) != 0 || len(other.depth) != 0 || other.rows[0].events(11, 9, false).touched != nil {
			t.Fatal("yesterday leaked")
		}
	})
}

func TestG04ReplayDrawdownFilter(t *testing.T) {
	const day = "20261211"
	for _, gap := range []bool{false, true} {
		t.Run(map[bool]string{true: "missing only hit", false: "complete"}[gap], func(t *testing.T) {
			tables := identitySample(t, day)
			bar := func(tm string, price, high float64) []any {
				return []any{stockA, iso(day) + " " + tm + ":00", price, high, price, price, 100., 100 * price}
			}
			rows := [][]any{bar("09:30", 10.5, 10.7), bar("10:00", 10.6, 10.75)}
			if !gap {
				rows = append(rows, bar("09:45", 11, 11))
			}
			tables["stk_mins"] = table{Items: rows}
			args := url.Values{"view": {"table"}, "until": {"10:00"}, "codes": {stockA}, "fields": {"code,price,high,from_high_pct,is_zt,touched,opened"}}
			query := func() obj {
				out, err := screenTable([]string{day, "20261210"}, day, args)
				if err != nil {
					t.Fatal(err)
				}
				return out
			}
			row := query()["rows"].([]obj)[0]
			if row["price"] != 10.6 || row["is_zt"] != false {
				t.Fatal(row)
			}
			if gap && (row["high"] != nil || row["from_high_pct"] != nil || row["touched"] != nil || row["opened"] != nil) {
				t.Fatal(row)
			}
			if !gap && (row["high"] != 11. || row["from_high_pct"] != -3.64 || row["touched"] != true || row["opened"] != true) {
				t.Fatal(row)
			}
			args.Set("where", "{\"field\":\"from_high_pct\",\"max\":-3}")
			out := query()
			if gap && (out["unknown"] != 1 || out["count"] != 0) || !gap && (out["unknown"] != 0 || out["count"] != 1) {
				t.Fatal(out)
			}
		})
	}
}

func TestG02InvalidHighPreservesLastInChart(t *testing.T) {
	b := studies.BarInput{RawOpen: 9.8, RawLow: 9.5, RawHigh: 9.9, RawClose: 10}
	checkPrices(&b)
	if b.RawClose != 10 || b.RawOpen != 9.8 || b.RawLow != 9.5 || !math.IsNaN(b.RawHigh) {
		t.Fatal("bad high invalidated independent prices", b)
	}
}
