package main

import (
	"encoding/json"
	"net/url"
	"testing"
)

func TestRankingLiveFacts(t *testing.T) {
	// Reuse the controlled 11:00 quote and the dated equity adapter. Bind
	// to the local session date because desk rejects historical live stamps.
	day := today()
	stamp := iso(day) + " 11:00:01"
	rt := table{Items: [][]any{
		{"300750.SZ", "宁德时代", stamp, 200., 203., 205., 201., 204., 10000., 2040000.},
		{"000001.SZ", "平安银行", stamp, 10., 10., 11., 9., 10., 10000., 100000.},
		{"600000.SH", "浦发银行", stamp, nil, 10., 11., 9., 10., nil, 90000.},
	}}
	f, err := parseFrame(&universe{day: day}, rt, stamp)
	if err != nil {
		t.Fatal(err)
	}
	f.shares = readEquity(day, table{Items: [][]any{
		{"300750.SZ", day, nil, 80.},
		{"000001.SZ", shift(day, -1), 120., 90.},
		{"600000.SH", day, 110., 90.},
	}}).rows
	f.applyLiveFacts(directory{Names: map[string]security{
		"300750.SZ": {Industry: "电气设备", Spell: "NDSD"},
	}})
	old, oldMem := stream.frames, mem
	t.Cleanup(func() { stream.frames, mem = old, oldMem })
	stream.frames, mem = []*frame{f}, map[string]*entry{}
	out, err := workQuery([]string{day, shift(day, -1)}, day, url.Values{"view": {"stocks"}, "asof": {stamp}})
	if err != nil {
		t.Fatal(err)
	}
	var rows []obj
	if err := json.Unmarshal(toJSON(out["rows"]), &rows); err != nil || len(rows) != 3 {
		t.Fatal(err, rows)
	}
	a, b, c := rows[0], rows[1], rows[2]
	if a["industry"] != "电气设备" || a["spell"] != "NDSD" || a["float_mv"] != 163200000. || a["turn"] != 1.25 || a["ratio"] != nil {
		t.Fatal("expected 204 yuan × 800000 shares and 10000 / 800000 × 100", a)
	}
	if b["float_mv"] != nil || b["turn"] != nil || b["industry"] != nil || b["close"] != 10. || b["amount"] != 100000. || b["pct"] != 0. {
		t.Fatal("other-day equity or missing directory changed price facts", b)
	}
	if c["float_mv"] != 9000000. || c["turn"] != nil || c["pct"] != nil || c["amount"] != 90000. {
		t.Fatal("missing volume or reference affected independent fields", c)
	}
}

func TestRankingObservations(t *testing.T) {
	chartHistoryTest(t)
	const day = "20261211"
	dates := []string{day, "20261210", "20261209"}
	d, err := dayFor(day)
	if err != nil {
		t.Fatal(err)
	}
	f, err := replayFrame(day, dates[1], "11:00")
	if err != nil {
		t.Fatal(err)
	}
	for _, point := range []struct {
		until  string
		quotes []quote
	}{{"", d.Rows}, {"11:00", f.rows}} {
		p := url.Values{"view": {"stocks"}}
		if point.until != "" {
			p.Set("until", point.until)
		}
		out, err := workQuery(dates, day, p)
		if err != nil {
			t.Fatal(err)
		}
		byCode := map[string]quote{}
		for _, q := range point.quotes {
			byCode[q.Code] = q
		}
		rows := out["rows"].([]obj)
		if len(rows) != 5583 || len(byCode) != 5579 {
			t.Fatal(point.until, "listed/traded", len(rows), len(byCode))
		}
		for _, r := range rows {
			code := str(r["code"])
			q, ok := byCode[code]
			if !ok {
				if r["close"] != nil || r["pct"] != nil || r["amount"] != nil || r["updated"] != false {
					t.Fatal("untraded quote", r)
				}
				continue
			}
			if r["close"] != q.Close || r["pct"] != q.Pct || r["amount"] != q.Amount {
				t.Fatal(point.until, "changed quote", r)
			}
			if point.until == "" {
				if r["float_mv"] != optionalCell(q.Cap) || r["industry"] != nil || r["turn"] != optionalCell(q.Turn) || r["ratio"] != optionalCell(q.Ratio) {
					t.Fatal("daily fields", r)
				}
			} else {
				if r["industry"] != nil || r["ratio"] != nil || r["priceSource"] != "stk_mins" || q.Cap != nil || q.Turn != nil {
					t.Fatal("replay source, shared quote or closing fields", r)
				}
				if code == "300750.SZ" && (r["turn"].(float64) != q.Shares/4260617083.*100 || r["float_mv"].(float64) != q.Close*4260617083.) {
					t.Fatal("replay equity", r)
				}
			}
			delete(byCode, code)
		}
		if len(byCode) != 0 || len(point.quotes) == 0 {
			t.Fatal(point.until, "missing rows", len(byCode))
		}
		t.Logf("%s %s: %d quotes", day, out["cutoff"], len(point.quotes))
	}
}
