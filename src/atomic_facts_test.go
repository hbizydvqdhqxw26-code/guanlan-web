package main

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestAtomicBarFacts(t *testing.T) {
	// Raw rows retained by the narrow Dec 12 probe, including null and zero values.
	const day = "20261211"
	var rt table
	e := json.Unmarshal([]byte(`{"items":[
 ["920113.BJ","N邦泽","2026-12-11 15:32:32",32.52,47.44,50.12,44.02,44.07,8121388,387186975.26,0,44.07,40221,44.08,1600],
 ["920023.BJ","*ST田野","2026-12-11 15:32:32",0.56,0.55,0.57,0.52,0.53,16844193,9114350.20,0,0.53,91858,0.54,285684],
 ["002370.SZ","亚太药业","2026-12-11 17:00:33",4.15,4.11,4.18,4.06,4.15,10872200,44749809,15489,4.14,22300,4.15,169600],
 ["000972.SZ","*ST中基","2026-12-11 17:01:12",3.58,0,0,0,0,0,0,0,0,0,0,0],
 ["603213.SH","镇洋发展","2026-12-11 16:29:44",14.75,0,0,0,14.75,0,0,0,0,0,0,0]
 ]}`), &rt)
	if e != nil {
		t.Fatal(e)
	}
	u := universe{day: day, listed: map[string]bool{}, suspended: map[string]bool{"000972.SZ": true, "603213.SH": true}, first: map[string]bool{"920113.BJ": true}, refs: map[string]float64{"920113.BJ": 32.52}}
	for _, r := range rt.Items {
		u.listed[str(r[0])] = true
	}
	at := time.Date(2026, 12, 11, 18, 0, 0, 0, sh)
	cv := u.check(rt, "已收盘", at)
	if cv.Valid != 3 || cv.Traded != 3 || cv.FirstDay != 1 || cv.Suspended != 2 || cv.err() != nil {
		t.Fatal(cv)
	}
	for _, ref := range []any{32.52, nil, 0.} {
		rt.Items[0][3] = ref
		f, err := parseFrame(&u, rt, at.Format(time.DateTime))
		if err != nil {
			t.Fatal(err)
		}
		f.depth = map[string]l1{"920113.BJ": {Time: str(rt.Items[0][2])}}
		b := f.dayBar("920113.BJ")
		if b["referenceKind"] != "listingDay" || b["preClose"] != nil || b["referencePrice"] != 32.52 || b["close"] != 44.07 || f.rows[0].Pct != 35.5166 {
			t.Fatal(b)
		}
		if summarize(f.rows)["flat"] != 1 {
			t.Fatal("suspended names in breadth")
		}
		t.Logf("IPO input=%v source=%v pct=%.4f", ref, b["referenceSource"], f.rows[0].Pct)
	}
	// No reference anywhere: keep OHLC and volume. Never synthesize a flat price.
	u.refs = nil
	rt.Items[0][3] = nil
	f, e := parseFrame(&u, rt, at.Format(time.DateTime))
	if e != nil {
		t.Fatal(e)
	}
	v := summarize(f.rows)
	if v["traded"] != 3 || v["total"] != 2 || v["flat"] != 1 {
		t.Fatal(v)
	}
	all, _ := sampleMembers(f.rows, "all")
	g := groupSample(takeSample(f), u.listed)
	if len(all) != 3 || g["count"] != 2 || g["traded"] != 3 || g["amount"] != 441051134.46 || v["valid"] != 3 {
		t.Fatal(g, v)
	}
	flat, _ := sampleMembers(f.rows, "flat")
	if len(flat) != 1 || flat[0]["code"] != "002370.SZ" {
		t.Fatal(flat)
	}
	for _, q := range f.rows {
		if q.Code == "920113.BJ" && (q.view()["pct"] != nil || q.Close != 44.07 || q.Vol <= 0) {
			t.Fatal(q)
		}
	}
}

// Exercise both adapters with the same actual daily row set. The intraday
// transport shape, clock, book and mutations are controlled, not recorded ticks.
func TestRealMarketDegradation(t *testing.T) {
	if os.Getenv("OBSERVE_CONFIG") == "" {
		t.Skip("requires local 20261211 raw cache")
	}
	const day = "20261211"
	old := dir
	dir = "../output/data"
	defer func() { dir = old }()
	daily, e := cached("ts2daily"+string(toJSON(params{"trade_date": day}))+dailyFields, 0, func() (table, error) { return table{}, fmt.Errorf("missing 20261211 raw daily cache") })
	if e != nil {
		t.Fatal(e)
	}
	if len(daily.Items) != 5579 {
		t.Fatal("wrong fixture")
	}
	u := universe{day: day, listed: map[string]bool{}, suspended: map[string]bool{}}
	for _, c := range []string{"000972.SZ", "002717.SZ", "301611.SZ", "603213.SH"} {
		u.listed[c] = true
		u.suspended[c] = true
	}
	at := time.Date(2026, 12, 11, 11, 0, 0, 0, sh)
	rt := table{Fields: strings.Split(rtFields, ",")}
	for _, d := range daily.Items {
		c := str(d[0])
		u.listed[c] = true
		rt.Items = append(rt.Items, []any{c, c, at.Format(time.DateTime), d[6], d[2], d[3], d[4], d[5], num(d[8]) * 100, num(d[9]) * 1000, 100., num(d[5]), 200., 0., 0.})
	}
	for _, live := range []bool{false, true} {
		src, phase := daily, ""
		if live {
			src, phase = rt, "盘中"
		}
		if e := u.check(src, phase, at).err(); e != nil {
			t.Fatal(e)
		}
		tested := 0
		for _, n := range []int{1, 2, 17, len(src.Items) / 2, len(src.Items) - 1, len(src.Items)} {
			for _, mode := range []string{"nil", "short", "zero-price", "nan", "negative", "bad-range", "date", "duplicate", "outside", "volume-only", "null-amount", "blank", "carry", "stale", "zero-preserve-book"} {
				if !live && (mode == "stale" || mode == "zero-preserve-book") {
					continue
				}
				v := table{Fields: src.Fields, Items: slices.Clone(src.Items)}
				for i := 0; i < n; i++ {
					// Permute the affected identities, including at batch boundaries.
					j := (i*31 + 17) % len(v.Items)
					r := slices.Clone(src.Items[j])
					v.Items[j] = r
					start, ref := 2, 6
					if live {
						start, ref = 4, 3
					}
					switch mode {
					case "nil":
						r[start+3] = nil
					case "short":
						v.Items[j] = r[:8]
					case "zero-price":
						r[start+3] = 0.
					case "nan":
						r[start] = math.NaN()
					case "negative":
						r[start+2] = -1.
					case "bad-range":
						r[start+1] = num(r[start+3]) * 0.5
					case "date":
						if live {
							r[2] = "2026-12-10 11:00:00"
						} else {
							r[1] = "20261210"
						}
					case "duplicate":
						r[0] = src.Items[0][0]
					case "outside":
						r[0] = "999999.SH"
					case "volume-only":
						r[9] = 0.
					case "null-amount":
						r[9] = nil
					case "stale":
						r[2] = "2026-12-11 10:30:00"
					default:
						for k := start; k < start+4; k++ {
							r[k] = 0.
							if mode == "carry" {
								r[k] = r[ref]
							}
						}
						for k := 8; k < len(r); k++ {
							if k <= 10 || mode != "zero-preserve-book" {
								r[k] = 0.
							}
						}
						if !live {
							r[7] = 0.
						}
					}
				}
				var kept table
				cv := u.inspect(v, phase, at, nil, &kept)
				want := len(src.Items) - n
				switch mode {
				case "nan", "negative", "bad-range":
					// Losing one bar field must not erase an independent trade.
					want = len(src.Items)
					start := 2
					if live {
						start = 4
					}
					field := start + map[string]int{"nan": 0, "negative": 2, "bad-range": 1}[mode]
					for i := 0; i < n; i++ {
						j := (i*31 + 17) % want
						if j >= len(kept.Items) || kept.Items[j][field] != nil || kept.Items[j][start+3] != src.Items[j][start+3] || kept.Items[j][9] != src.Items[j][9] {
							t.Fatal("bad bar isolation", live, mode, n, j)
						}
					}
				case "stale":
					// An earlier trade is still part of the cumulative price sample.
					want = len(src.Items)
					if cv.BadTime != 0 || cv.Valid != want || cv.Comparable != want {
						t.Fatal("earlier source time erased the trade", cv)
					}
				case "volume-only", "null-amount":
					want = len(src.Items)
					if cv.Comparable != want || cv.err() != nil {
						t.Fatal("amount changed price coverage", live, mode, n, cv)
					}
					var quotes []quote
					if live {
						frame, err := parseFrame(&u, kept, at.Format(time.DateTime))
						if err != nil {
							t.Fatal(err)
						}
						quotes = frame.rows
					} else {
						for _, row := range kept.Items {
							quotes = append(quotes, dailyQuote(row, &u, security{}, ""))
						}
					}
					stats := summarize(quotes)
					if stats["amountCount"] != want-n || stats["total"] != want || comparisonFields(stats)["amount"] != nil {
						t.Fatal("amount sample", mode, n, stats)
					}
				case "duplicate":
					want = 0
					for _, row := range v.Items {
						if row[0] != src.Items[0][0] {
							want++
						}
					}
				}
				if len(kept.Items) != want || cv.Valid != want || want < len(src.Items) && (cv.err() == nil || cv.State == "complete") {
					t.Fatal("wrong impact", live, mode, n, want, len(kept.Items), cv)
				}
				tested++
			}
		}
		t.Logf("real daily rows=%d live adapter=%t mutations=%d no false completeness", len(src.Items), live, tested)
	}
}

func TestOpeningToCloseEvidence(t *testing.T) {
	const day = "20261211"
	// 002581.SZ actually prints 4.14 and zero volume at 09:30 and 09:31.
	// The book is controlled here. The 09:32 bar traded 5400 shares.
	a, b := "002581.SZ", "002370.SZ"
	u := universe{day: day, listed: map[string]bool{a: true, b: true}, suspended: map[string]bool{}}
	open := time.Date(2026, 12, 11, 9, 30, 0, 0, sh)
	rt := table{Items: [][]any{
		{a, a, open.Format(time.DateTime), 4.14, 4.14, 4.14, 4.14, 4.14, 0., 0., 0., 4.13, 800., 4.14, 200.},
		{b, b, open.Format(time.DateTime), 4.15, 4.15, 4.15, 4.15, 4.15, 500., 2075., nil, 0., 0., 4.16, 200.},
	}}
	cv := u.check(rt, "盘中", open)
	if cv.err() == nil || cv.Valid != 1 || cv.Comparable != 1 {
		t.Fatal(cv)
	}
	early, _ := parseFrame(&u, rt, open.Format(time.DateTime))
	early.coverage = cv
	early.depth = map[string]l1{a: {Time: open.Format(time.DateTime), Bid: 4.13, BidSize: 800.}}
	if summarize(early.rows)["flat"] != 1 || early.dayBar(a) != nil {
		t.Fatal("invented a trade")
	}
	daily := table{Items: [][]any{{a, day, 0., 0., 0., 0., 4.14, 0., 0., 0.}, {b, day, 4.15, 4.15, 4.15, 4.15, 4.15, 0., 5., 2.075}}}
	if v := u.checkAgainst(daily, "", open, early); v.Valid != 1 || v.err() == nil {
		t.Fatal("09:30 used for closing", v)
	}
	end := *early
	end.depth = map[string]l1{a: {Time: "2026-12-11 15:00:00"}}
	if v := u.checkAgainst(daily, "", open, &end); v.err() == nil {
		t.Fatal("uncorroborated close")
	}
	end.depth[a] = l1{Time: "2026-12-11 15:00:00", Bid: 4.13, BidSize: 800.}
	if v := u.checkAgainst(daily, "", open, &end); v.Valid != 1 || v.err() == nil {
		t.Fatal("book is not a closing trade", v)
	}
	next := open.Add(2 * time.Minute)
	rt.Items[0] = []any{a, a, next.Format(time.DateTime), 4.14, 4.14, 4.16, 4.14, 4.16, 5400., 22396., nil, 4.15, 500., 4.16, 600.}
	rt.Items[1][2] = next.Format(time.DateTime)
	if v := u.checkAgainst(rt, "盘中", next, early); v.Valid != 2 || v.err() != nil {
		t.Fatal("first trade", v)
	}
	later, _ := parseFrame(&u, rt, next.Format(time.DateTime))
	if v := u.checkAgainst(daily, "", open, later); v.Conflicts != 1 || v.err() == nil {
		t.Fatal("lost intraday trade", v)
	}
	later.date = "20261210"
	if v := u.checkAgainst(daily, "", open, later); v.Conflicts != 0 || v.Valid != 1 || v.err() == nil {
		t.Fatal("cross-session leak", v)
	}
	t.Log("09:30 quoted only → 09:32 traded → contradictory daily rejected; another day ignored")
}
