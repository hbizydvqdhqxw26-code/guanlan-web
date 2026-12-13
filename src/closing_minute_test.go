package main

import (
	"encoding/csv"
	"fmt"
	"math"
	"net/url"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"
)

// These are source observations, including the zero-volume auction
// response. They are never loaded by the service.
func TestBJCloseEvidence(t *testing.T) {
	const day, prev = "20261211", "20261210"
	old := mem
	mem = map[string]*entry{}
	defer func() { mem = old }()
	file, e := os.Open("testdata/bj_close_20261211.csv")
	if e != nil {
		t.Fatal(e)
	}
	defer file.Close()
	rows, e := csv.NewReader(file).ReadAll()
	if e != nil || len(rows) != 264 {
		t.Fatal(e, len(rows))
	}
	var endpoints table
	a := processResult{Date: day, Through: "15:00", Step: 15}
	d := &dayData{ByCode: map[string]int{}}
	for _, row := range rows[1:] {
		c := row[0]
		if _, dup := d.ByCode[c]; dup || !strings.HasSuffix(c, ".BJ") {
			t.Fatal(c)
		}
		v := map[string]float64{}
		for i, s := range row[1:] {
			v[rows[0][i+1]], e = strconv.ParseFloat(s, 64)
			if e != nil {
				t.Fatal(e)
			}
		}
		price, minute := v["daily_close"], v["m1_close_1500"]
		vol, amount := v["daily_lots"], v["daily_thousand_yuan"]*1000
		if price == minute || minute != v["m5_close_1500"] || minute != v["m15_close_1500"] ||
			price != v["m5_close_1505"] || price != v["m15_close_1515"] ||
			minute != v["stk_auction_c_close"] || v["stk_auction_c_vol"] != 0 || v["stk_auction_c_amount"] != 0 ||
			math.Abs(vol*100-v["shares_through_1500"]-v["m1_vol_1501"]) > 0.001 ||
			math.Abs(amount-v["yuan_through_1500"]-v["m1_amount_1501"]) > 0.005 {
			t.Fatal("inconsistent source evidence", row)
		}
		open := func(stamp string, px, shares, yuan float64) []any {
			return []any{c, "2026-12-11 " + stamp, px, px, px, px, shares, yuan}
		}
		raw := table{Items: [][]any{open("15:00:00", minute, v["m1_vol_1500"], v["m1_amount_1500"]), open("15:01:00", v["m1_close_1501"], v["m1_vol_1501"], v["m1_amount_1501"])}}
		regular, labels := regularMinutes("stk_mins", c, "1", raw)
		if len(regular.Items) != 1 || regular.Items[0][5] != price || regular.Items[0][1] != "2026-12-11 15:00:00" || labels["2026-12-11 15:00:00"] != "2026-12-11 15:01:00" || raw.Items[1][1] != "2026-12-11 15:01:00" {
			t.Fatal(c, regular, labels)
		}
		d.ByCode[c] = len(d.Rows)
		d.Rows = append(d.Rows, quote{Code: c, Close: price, Vol: vol, Amount: amount})
		a.Last = append(a.Last, minutePoint{Code: c, Close: minute, Amount: v["yuan_through_1500"]})
		endpoints.Items = append(endpoints.Items,
			[]any{c, "2026-12-11 15:00:00", minute, v["m1_vol_1500"], v["m1_amount_1500"]},
			[]any{c, "2026-12-11 15:01:00", v["m1_close_1501"], v["m1_vol_1501"], v["m1_amount_1501"]})
	}
	memo("intraday-v10-20261211-15-15:00", time.Minute, func() (processResult, error) { return a, nil })
	for _, date := range []string{day, prev} {
		for _, code := range []string{"000001.SH", "399106.SZ"} {
			memo(fmt.Sprint("idxmin", code, date, "15:00", false), time.Minute, func() (map[string]obj, error) { return nil, nil })
		}
	}
	v := obj{"date": day, "previous": prev, "cutoff": "15:00", "indices": []obj{}}
	got, e := pulse(v, 0, false)
	if e != nil {
		t.Fatal(e)
	}
	if got["closeDetails"] != nil || got["differences"] != nil {
		t.Fatal("investigation leaked into pulse")
	}
	warnings, details := auditCloseFixture(a.Last, d, endpoints)
	if len(details) != 263 || len(warnings) != 0 || details[0]["minuteClose"] != 9.56 || details[0]["close"] != 9.53 || details[0]["nextTime"] != "2026-12-11 15:01:00" {
		t.Fatalf("details=%d warnings=%d", len(details), len(warnings))
	}
	t.Log("verified time labels", len(details), details[0])
	// Break independent checks, including duplicate rows and an unexplained
	// difference on another venue. None may be silenced.
	endpoints.Items[0][3] = 1.
	endpoints.Items[3][1] = "2026-12-10 15:01:00"
	endpoints.Items[5][2] = 99.
	endpoints.Items[7][4] = nil
	endpoints.Items[9][3] = 0.
	d.Rows[5].Amount += 100
	endpoints.Items[13] = endpoints.Items[12]
	a.Last[7].MissingAmount = true
	d.ByCode["000001.SZ"] = len(d.Rows)
	d.Rows = append(d.Rows, quote{Code: "000001.SZ", Close: 12.10})
	a.Last = append(a.Last, minutePoint{Code: "000001.SZ", Close: 12., Amount: 1.})
	warnings, _ = auditCloseFixture(a.Last, d, endpoints)
	if len(warnings) != 9 {
		t.Error("unverified differences lost", len(warnings))
	}
	v["replay"] = true
	got, e = pulse(v, 0, false)
	if e != nil || got["closeDetails"] != nil || got["differences"] != nil {
		t.Error("post-close data in replay", e)
	}
}

func TestMinuteCloseAndCutoff(t *testing.T) {
	const code, day = "920000.BJ", "20261211"
	old := mem
	mem = map[string]*entry{}
	defer func() { mem = old }()
	memo("calendar"+sessionDate(now()), time.Minute, func() ([]string, error) { return []string{day, "20261210"}, nil })
	memo("identities:"+day, time.Minute, func() (*universe, error) { return &universe{day: day, listed: map[string]bool{code: true}}, nil })
	memo("raw"+day, time.Minute, func() (table, error) {
		return table{Items: [][]any{{code, day, 9.50, 9.6, 9.4, 9.53, 9.4, nil, 3662.85, 3470.38383}}}, nil
	})
	for _, from := range []string{"2026-12-11 09:00:00", "2026-11-15 09:30:00"} {
		p := params{"ts_code": code, "freq": "1min", "start_date": from, "end_date": "2026-12-11 15:01:00"}
		memo("chart-table:stk_mins"+string(toJSON(p))+chartMinuteFields, time.Minute, func() (table, error) {
			return table{Items: [][]any{{code, "2026-12-11 14:56:00", 9.56, 9.56, 9.56, 9.56, 100., 956.}, {code, "2026-12-11 15:00:00", 9.56, 9.56, 9.56, 9.56, 0., 0.}, {code, "2026-12-11 15:01:00", 9.53, 9.53, 9.53, 9.53, 4550., 43361.5}}}, nil
		})
	}
	for _, replay := range []bool{true, false, true} {
		p := url.Values{"date": {day}, "code": {code}, "period": {"1"}}
		if replay {
			p.Set("until", "15:00")
		}
		m, e := query("minute", p)
		if e != nil {
			t.Fatal(e)
		}
		c, e := chartPoint([]string{day, "20261210"}, day, code, p)
		if e != nil {
			t.Fatal(e)
		}
		bars, e := c.minutes()
		if e != nil || len(bars.bars) != 2 || bars.bars[0].RawClose != 9.56 || bars.bars[1].RawClose != 9.53 || bars.rawTimes[bars.bars[1].Date] != "2026-12-11 15:01:00" {
			t.Fatal(e, bars)
		}
		if last := m.(obj)["rows"].([]obj)[1]; last["tradeTime"] != "2026-12-11 15:01:00" || last["time"] != "15:00" {
			t.Fatal(last)
		}
		for _, out := range []obj{m.(obj), c.metadata(bars)} {
			if out["minuteTime"] != "2026-12-11 15:00:00" || out["minuteClose"] != 9.53 || replay && out["officialClose"] != nil || !replay && out["officialClose"] != 9.53 {
				t.Error("minute endpoint", replay, out)
			}
		}
	}
}

// Historical investigation only. Exercise the independent raw labels and turnover checks against the CSV.
func auditCloseFixture(mismatches []minutePoint, d *dayData, endpoints table) ([]obj, []obj) {
	const end, next = "2026-12-11 15:00:00", "2026-12-11 15:01:00"
	tails := map[string][][]any{}
	for _, r := range endpoints.Items {
		tails[str(r[0])] = append(tails[str(r[0])], r)
	}
	warnings, details := []obj{}, []obj{}
	for _, b := range mismatches {
		q := d.Rows[d.ByCode[b.Code]]
		row := obj{"code": q.Code, "name": q.Name, "close": q.Close, "minuteClose": b.Close, "minuteTime": end}
		if pair := tails[b.Code]; len(pair) == 2 && !b.MissingAmount && b.Amount > 0 {
			x, y := pair[0], pair[1]
			if x[1] == next {
				x, y = y, x
			}
			vol, amount := num(y[3]), num(y[4])
			if x[1] == end && x[2] == b.Close && x[3] == 0.0 && x[4] == 0.0 &&
				y[1] == next && y[2] == q.Close && vol > 0 && amount > 0 &&
				math.Abs(amount-vol*q.Close) < 0.005 && math.Abs(b.Amount+amount-q.Amount) < 0.005 {
				row["nextTime"], row["nextClose"], row["nextVolumeShares"], row["nextAmount"] = next, q.Close, vol, amount
				row["reason"] = "15:00 一分钟零成交，15:01 末价及累计成交额与日线一致"
				details = append(details, row)
				continue
			}
		}
		warnings = append(warnings, row)
	}
	return warnings, details
}
