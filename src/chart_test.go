package main

import (
	"bytes"
	"encoding/json"
	studies "guanlanweb/studies"
	"net/url"
	"os"
	"testing"
)

func TestChartWindows(t *testing.T) {
	if os.Getenv("OBSERVE_CONFIG") == "" {
		t.Skip("real Tushare")
	}
	if e := configure(os.Getenv("OBSERVE_CONFIG")); e != nil {
		t.Fatal(e)
	}
	orig := dir
	defer func() { dir = orig }()
	dir = "../output/data"
	dates := []string{"20261211", "20261210", "20261209"}
	for _, period := range []string{"D", "W", "M", "1", "5", "15", "30", "60"} {
		t.Run(period, func(t *testing.T) {
			p := url.Values{"period": {period}, "until": {"11:00"}}
			d, e := chartQuery(dates, dates[0], "300750.SZ", p)
			if e != nil {
				t.Fatal(e)
			}
			through := str(d["through"])
			if through > "2026-12-11 11:00:00" || d["live"] != false || len(d["bars"].([]obj)) == 0 {
				t.Fatal(through)
			}
			t.Log(period, d["source"], d["prefix"], d["first"], through, d["partialNote"])
			if _, e = json.Marshal(d); e != nil {
				t.Fatal(e)
			}
			if period == "D" {
				p.Set("count", "1200")
				b, e := chartQuery(dates, dates[0], "300750.SZ", p)
				if e != nil {
					t.Fatal(e)
				}
				before, after := d["series"].(studies.Lines), b["series"].(studies.Lines)
				for id, g := range before {
					for k, values := range g {
						v := after[id][k]
						if len(v) <= len(values) || !bytes.Equal(toJSON(values), toJSON(v[len(v)-len(values):])) {
							t.Fatal(id, k)
						}
					}
				}
				last := d["bars"].([]obj)[419]
				if through != "2026-12-11" || last["close"] != 203.19 || last["turnover"] != nil || d["unfinished"] != true || d["factorDate"] != "20261211" {
					t.Fatal("not the unfinished morning candle", last)
				}
				if num(last["high"]) >= 207.48 || num(last["amount"]) <= 0 {
					t.Fatal("bad minute range", last)
				}
			}
		})
	}
	t.Log(apiAttempts.snapshot())
}
func TestProCalculations(t *testing.T) {
	config := studies.Parameters{}
	for _, x := range studies.IndicatorGlossary() {
		config[x.ID] = nil
	}
	series := studies.NewSeriesFromBars("sz300750", []studies.BarInput{{Close: 12, Open: 11, High: 12, Low: 10}})
	lines, e := studies.Calculate(series, config)
	if e != nil {
		t.Fatal(e)
	}
	if len(lines) < 24 || lines["ma"]["s1"][0] != nil {
		t.Fatal(len(lines))
	}
}

// TestSuspensionHistory asks the provider for an actual full-day suspension,
// then verifies that the missing session never turns into a zero bar.
func TestSuspensionHistory(t *testing.T) {
	if os.Getenv("CHART_COUNTEREXAMPLES") != "1" {
		t.Skip("provider verification")
	}
	if e := configure(os.Getenv("OBSERVE_CONFIG")); e != nil {
		t.Fatal(e)
	}
	orig := dir
	defer func() { dir = orig }()
	dir = "../output/data"
	day := "20261211"
	v, e := ts("suspend_d", params{"trade_date": day, "suspend_type": "S"}, "ts_code,trade_date,suspend_timing,suspend_type", ttl(day))
	if e != nil {
		t.Fatal(e)
	}
	for _, r := range v.Items {
		code := str(r[0])
		if !validCode.MatchString(code) || str(r[1]) != day || str(r[2]) != "" || str(r[3]) != "S" {
			continue
		}
		d, e := chartQuery([]string{day}, day, code, url.Values{"adj": {"raw"}})
		if e != nil {
			t.Fatal(e)
		}
		t.Log(code, day, "suspend_d", d["through"], d["partialNote"])
		if str(d["through"]) >= iso(day) {
			t.Fatal("suspended day has OHLC")
		}
		return
	}
	t.Fatal("no full day suspension")
}

func TestCompareChart(t *testing.T) {
	if os.Getenv("CHART_COUNTEREXAMPLES") != "1" {
		t.Skip("provider verification")
	}
	if e := configure(os.Getenv("OBSERVE_CONFIG")); e != nil {
		t.Fatal(e)
	}
	orig := dir
	defer func() { dir = orig }()
	dir = "../output/data"
	day := "20261211"
	for _, period := range []string{"D", "5"} {
		d, e := chartQuery([]string{day}, day, "000001.SH", url.Values{"period": {period}})
		if e != nil {
			t.Error(e)
			continue
		}
		t.Log(period, d["through"], d["bars"].([]obj)[len(d["bars"].([]obj))-1])
	}
}
