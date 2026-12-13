package main

import (
	"net/url"
	"slices"
	"testing"
)

func TestVolumePaceClock(t *testing.T) {
	for at, minutes := range map[string]float64{"09:30": 0, "09:30:30": 0.5, "10:30": 60, "11:30": 120, "12:15": 120, "13:00": 120, "13:15": 135, "15:00": 240, "15:10": 240} {
		if elapsedMinutes(at) != minutes {
			t.Fatal(at, elapsedMinutes(at))
		}
		v := volumePace{mean: map[string]float64{"A": 10}, minutes: 240}
		got := v.ratio(quote{Code: "A", Vol: 1200, stamp: at})
		if minutes == 0 && got != nil || minutes > 0 && got != round(120/minutes, 4) {
			t.Fatal(at, got)
		}
	}
}

func TestVolumePaceIdentity(t *testing.T) {
	dates := []string{"5", "4", "3", "2", "1"}
	var raw [5]table
	for i, d := range dates {
		c := "920001.BJ"
		if i >= 2 {
			c = "830001.BJ"
		}
		raw[i].Items = [][]any{{c, d, nil, nil, nil, nil, nil, nil, 2400., nil}, {"300750.SZ", d, nil, nil, nil, nil, nil, nil, 1200., nil}}
	}
	raw[2].Items[1][8] = nil
	got := meanLots(raw, dates, table{Items: [][]any{{"830001.BJ", "920001.BJ"}}})
	if got["920001.BJ"] != 10 || got["830001.BJ"] != 10 || got["300750.SZ"] != 0 {
		t.Fatal(got)
	}
}

func TestReplayCumulativeFields(t *testing.T) {
	q := minuteState{}
	q.accumulate(minutePoint{Close: 8, Open: 8, Low: 7})
	q.accumulate(minutePoint{Close: 11, Open: 10, Low: 9, Amount: 1000, Shares: 100})
	var next minuteState
	next.resume(q.point("a"))
	next.accumulate(minutePoint{Close: 12, Open: 11, Low: 10, Shares: 0, MissingVolume: true, Amount: 1100})
	if next.open != 10 || next.low != 9 || next.high != 12 || next.amount != 2100 || next.shares != 0 || !next.missingVolume {
		t.Fatal(next)
	}
	q.accumulate(minutePoint{Close: 9, Low: 8, MissingAmount: true, Shares: 200})
	if q.shares != 300 || q.low != 8 || !q.missingAmount || q.amount != 0 {
		t.Fatal(q)
	}
	q.gap()
	q.accumulate(minutePoint{Close: 12, Low: 11, Amount: 1200, Shares: 100})
	if q.last != 12 || q.open != 10 || q.low != 0 || q.shares != 0 || q.amount != 0 {
		t.Fatal(q)
	}
}

func TestVolumePaceReal(t *testing.T) {
	chartHistoryTest(t)
	const day = "20261211"
	dates, err := calendar()
	if err != nil || slices.Index(dates, day) < 0 {
		t.Fatal(err)
	}
	for _, until := range []string{"11:00", "10:30", "11:30", "15:00", ""} {
		q := url.Values{"view": {"table"}, "fields": {"code,price,amount,volume,open,high,low,vwap,amplitude,turnover,volume_ratio_rt,volume_ratio"}, "limit": {"6000"}}
		if until != "" {
			q.Set("until", until)
		}
		before := apiAttempts.snapshot()
		v, err := screenTable(dates, day, q)
		if err != nil {
			t.Fatal(err)
		}
		rows := map[string]obj{}
		n := 0
		for _, r := range v["rows"].([]obj) {
			rows[str(r["code"])] = r
			if r["volume_ratio_rt"] != nil {
				n++
			}
			if until != "" && r["volume_ratio"] != nil {
				t.Fatal("日终量比泄漏", r)
			}
		}
		if n < 5000 {
			t.Fatalf("%s ratio coverage %d: %v", until, n, rows["300750.SZ"])
		}
		r := rows["300750.SZ"]
		if r["volume_ratio_rt"] != map[string]float64{"10:30": 1.4507, "11:00": 1.2555, "11:30": 1.3601, "15:00": 1.2669, "": 1.2669}[until] {
			t.Fatal("volume ratio", until, r)
		}
		if until == "11:00" && (r["price"] != 203.19 || r["open"] != 198.8 || r["low"] != 197.8 || r["amount"] != 4113340148.66 || r["volume"] != 204993.26 || r["vwap"] != 4113340148.66/20499326. || r["turnover"] != 20499326./4260617083.*100) {
			t.Fatal(r)
		}
		hot := netCalls.Load()
		p := url.Values{"view": {"stocks"}}
		if until != "" {
			p.Set("until", until)
		}
		d, err := workQuery(dates, day, p)
		if err != nil {
			t.Fatal(err)
		}
		for _, s := range d["rows"].([]obj) {
			if s["volume_ratio_rt"] != rows[str(s["code"])]["volume_ratio_rt"] {
				t.Fatal("ratio mismatch", s)
			}
		}
		q.Set("minvolume_ratio_rt", "1.5")
		q.Set("sort", "volume_ratio_rt")
		filtered, err := screenTable(dates, day, q)
		if err != nil || filtered["count"].(int) == 0 {
			t.Fatal(err)
		}
		if netCalls.Load() != hot {
			t.Fatal("hot queries collected data", netCalls.Load()-hot)
		}
		after := apiAttempts.snapshot()
		t.Logf("cutoff=%q known=%d hit=%v unknown=%v cold calls mins=%d daily=%d rt_k=%d hot=0 %v", until, n, filtered["count"], filtered["unknown"], after["stk_mins"]-before["stk_mins"], after["daily"]-before["daily"], after["rt_k"]-before["rt_k"], r)
	}
}
