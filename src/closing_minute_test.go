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
	memo(processKey(day, "15:00", observationStep), time.Minute, func() (processResult, error) { return a, nil })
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

// An unchanged last price does not make the closing trade redundant. Exercise
// both the full rebuild and a prefix ending immediately before the auction.
func TestBJCloseReplayPrefix(t *testing.T) {
	const day, bj, sz = "20261211", "920475.BJ", "300750.SZ"
	const at = "2026-12-11 "
	identitySample(t, day)
	memo("identities:"+day, time.Minute, func() (*universe, error) {
		return &universe{day: day, listed: map[string]bool{bj: true, sz: true}}, nil
	})
	bar := func(c, k string, px, n float64) []any { return []any{c, at + k + ":00", px, px, px, px, n, n * px} }
	seed := func(codes, freq, from, to string, items [][]any) {
		p := params{"ts_code": codes, "freq": freq, "start_date": at + from + ":00", "end_date": at + to + ":00"}
		_, e := cached("ts2stk_mins"+string(toJSON(p))+chartMinuteFields, 0, func() (table, error) { return table{Items: items}, nil })
		if e != nil {
			t.Fatal(e)
		}
	}
	var rows [][]any
	for _, key := range sessionKeys(observationStep, "15:00") {
		rows = append(rows, bar(bj, key, 10, 100), bar(sz, key, 15, 200))
	}
	seed(sz+","+bj, "15min", "09:00", "14:45", rows[:len(rows)-2])
	seed(sz+","+bj, "15min", "09:00", "15:00", rows)
	seed(sz+","+bj, "15min", "15:00", "15:00", rows[len(rows)-2:])
	seed(bj, "1min", "15:00", "15:01", [][]any{bar(bj, "15:01", 10, 30), bar(bj, "15:00", 10, 0)})
	before := datasetReads.snapshot()["stk_mins"]
	network := netCalls.Load()
	earlier, e := marketProcess(day, "14:45", 15, table{}, nil, false, processResult{})
	if e != nil || earlier.Partial || len(earlier.RawTimes) != 0 || datasetReads.snapshot()["stk_mins"] != before+1 || earlier.Last[1].Shares != 1600 {
		t.Fatal("unexpected earlier observation", e, earlier)
	}
	original := string(toJSON(earlier))
	for _, base := range []processResult{{}, earlier} {
		r, e := marketProcess(day, "15:00", 15, table{}, nil, true, base)
		if e != nil || r.Partial || r.Batches != 2 || len(r.RawTimes) != 1 || r.RawTimes[bj] != at+"15:01:00" || len(r.Rows) != 17 || len(r.Last) != 2 || r.BarCount != 34 || string(toJSON(r.Previous)) != string(toJSON(earlier.Last)) {
			t.Fatal("terminal batch or prefix", e, r)
		}
		if x := r.Last[1]; x.Code != bj || x.Shares != 1730 || x.Amount != 17300 || x.Close != 10 || r.Last[0].Shares != 3400 {
			t.Fatal("lost or double-counted volume", r.Last)
		}
	}
	if string(toJSON(earlier)) != original || netCalls.Load() != network {
		t.Fatal("prefix changed or unexpected request")
	}
	if processKey(day, "14:45", 15) != "intraday-v12-20261211-15-14:45" || processKey(day, "15:00", 15) == "intraday-v12-20261211-15-15:00" {
		t.Fatal("cache migration must only invalidate the changed window")
	}
}

func TestBJCloseEvidenceGaps(t *testing.T) {
	const day, code = "20261211", "920000.BJ"
	bar := func(k string, v any, amount float64) []any {
		return []any{code, "2026-12-11 " + k + ":00", 10., 11., 9., 11., v, amount}
	}
	placeholder := bar("15:00", 0., 0)
	tail := bar("15:01", 100., 1100)
	for _, tc := range []struct {
		name            string
		rows            [][]any
		partial, merged bool
	}{
		{"trade", [][]any{placeholder, tail}, false, true},
		{"empty", [][]any{bar("15:01", 0., 0), placeholder}, false, false},
		{"missing", [][]any{placeholder}, true, false},
		{"duplicate", [][]any{tail, placeholder, tail}, true, false},
		{"ambiguous", [][]any{bar("15:00", 100., 1100), tail}, true, false},
		{"no volume", [][]any{placeholder, bar("15:01", nil, 1100)}, true, false},
		{"later", [][]any{placeholder, bar("15:02", 100., 1100)}, true, false},
		{"failed", nil, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			data := identitySample(t, day)
			if tc.rows != nil {
				data["stk_mins"] = table{Items: tc.rows}
			}
			original := minutePoint{Code: code, Open: 10, Low: 9.5, High: 10.5, Close: 10, Amount: 500, Shares: 50}
			last := map[string]minutePoint{code: original}
			r := processResult{Date: day, Through: "15:00", Step: 15}
			r.mergeBJClose([]string{code}, last, nil)
			if r.Partial != tc.partial || (len(r.RawTimes) > 0) != tc.merged {
				t.Fatal(r)
			}
			if !tc.merged {
				if last[code] != original {
					t.Fatal("original bar changed", last)
				}
				return
			}
			r.mergeBJClose([]string{code}, last, nil)
			if x := last[code]; x.Open != 10 || x.Low != 9 || x.High != 11 || x.Close != 11 || x.Shares != 150 || x.Amount != 1600 || r.Batches != 1 {
				t.Fatal("invalid merge", x, r)
			}
		})
	}
}

// Use the daily cross-section only as an independent control after replay.
// The denominator for turnover remains the original premarket float.
func TestBJReplayCloseReal(t *testing.T) {
	chartHistoryTest(t)
	const day = "20261211"
	dates, err := calendar()
	if err != nil {
		t.Fatal(err)
	}
	p := url.Values{"view": {"table"}, "until": {"15:00"}, "venue": {"BJ"}, "fields": {"code,price,priceSource,tradeTime,volume,amount,turnover,float_shares,volume_ratio_rt,volume_ratio"}, "limit": {"6000"}}
	replay, err := screenTable(dates, day, p)
	if err != nil || replay["count"] != 359 || replay["sampleOnly"] == true {
		t.Fatal(err, replay["count"], replay["sampleOnly"])
	}
	official, err := dayFor(day)
	if err != nil {
		t.Fatal(err)
	}
	shares, err := premarket(day)
	if err != nil {
		t.Fatal(err)
	}
	delete(p, "until")
	closeTable, err := screenTable(dates, day, p)
	if err != nil {
		t.Fatal(err)
	}
	ratios := map[string]any{}
	for _, r := range closeTable["rows"].([]obj) {
		ratios[str(r["code"])] = r["volume_ratio_rt"]
	}
	mapped, known := 0, 0
	for _, r := range replay["rows"].([]obj) {
		c := str(r["code"])
		i, ok := official.ByCode[c]
		if !ok || r["priceSource"] != "stk_mins" || r["volume_ratio"] != nil {
			t.Fatal("replay source", r)
		}
		q := official.Rows[i]
		if r["price"] != q.Close || r["volume"] != q.Vol || math.Abs(num(r["amount"])-q.Amount) > 0.005 {
			t.Fatal("price/volume/amount", r)
		}
		floating := shares.rows[c].floating
		if floating <= 0 || r["float_shares"] != floating || r["turnover"] != q.Shares/floating*100 || r["volume_ratio_rt"] != ratios[c] {
			t.Fatal("dated turnover or five-day ratio", r)
		}
		if r["tradeTime"] != nil {
			if r["tradeTime"] != "2026-12-11 15:01:00" {
				t.Fatal("source time", r)
			}
			mapped++
		}
		if ratios[c] != nil {
			known++
		}
		delete(ratios, c)
	}
	if len(ratios) != 0 || mapped != 350 || known != 357 {
		t.Fatal(len(ratios), mapped, known)
	}
	t.Logf("BJ 359 checked, %d closing trades, %d valid ratios", mapped, known)
	for _, tc := range []struct {
		key, value    string
		hits, unknown int
	}{
		{"minvolume_ratio_rt", "1.5", 774, 9}, {"minturnover", "3", 1588, 4}, {"minturnover", "5", 784, 4},
	} {
		query := url.Values{"view": {"table"}, "until": {"15:00"}, "fields": {"code"}, tc.key: {tc.value}}
		hits, err := screenTable(dates, day, query)
		if err != nil || hits["count"] != tc.hits || hits["unknown"] != tc.unknown {
			t.Fatal(tc, err, hits["count"], hits["unknown"])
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
