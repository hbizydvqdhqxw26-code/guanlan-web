package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"

	studies "guanlanweb/studies"
)

func TestChartCountExpansion(t *testing.T) {
	chartHistoryTest(t)
	dates := []string{"20261211", "20261210"}
	p := url.Values{"until": {"11:00"}}
	var prior obj
	for _, n := range []int{420, 1020, 1620, 2220} {
		p.Set("count", strconv.Itoa(n))
		started := time.Now()
		v, e := chartQuery(dates, dates[0], "300750.SZ", p)
		if e != nil {
			t.Fatal(e)
		}
		payload, e := json.Marshal(v)
		if e != nil {
			t.Fatal(e)
		}
		t.Logf("count=%d prefix=%v bytes=%d compute+marshal=%v", n, v["prefix"], len(payload), time.Since(started))
		if prior != nil {
			shift := prior["prefix"].(int) - v["prefix"].(int)
			if shift <= 0 || !bytes.Equal(toJSON(prior["bars"]), toJSON(v["bars"].([]obj)[shift:])) || !bytes.Equal(toJSON(prior["rows"]), toJSON(v["rows"].([]studies.SourceIndicatorRow)[shift:])) {
				t.Fatal("history overlap", n)
			}
			for id, g := range prior["series"].(studies.Lines) {
				for line, old := range g {
					if !bytes.Equal(toJSON(old), toJSON(v["series"].(studies.Lines)[id][line][shift:])) {
						t.Fatal(id, line, n)
					}
				}
			}
		}
		prior = v
	}
	if prior["prefix"] != 0 {
		t.Fatal("expected listing boundary")
	}
}

// Seed the existing table cache, never a precomputed chart or indicator.
func chartSample(t *testing.T, rows, factors [][]any, factorErr error) func(string) obj {
	t.Helper()
	old := mem
	mem = map[string]*entry{}
	t.Cleanup(func() { mem = old })
	const day = "20261211"
	const code = "300750.SZ"
	p := params{"ts_code": code, "start_date": firstHistoryDay(day), "end_date": day}
	seed := func(api, fields string, items [][]any, err error) {
		memo("chart-table:"+api+string(toJSON(p))+fields, time.Minute, func() (table, error) { return table{Items: items}, err })
	}
	seed("daily", dailyFields, rows, nil)
	seed("daily_basic", "ts_code,trade_date,turnover_rate", nil, nil)
	seed("adj_factor", "ts_code,trade_date,adj_factor", factors, factorErr)
	memo("names"+today(), time.Minute, func() (directory, error) { return directory{}, nil })
	return func(adj string) obj {
		v, e := chartQuery([]string{day, "20261210"}, day, code, url.Values{"adj": {adj}})
		if e != nil {
			t.Fatal(e)
		}
		if _, e = json.Marshal(v); e != nil {
			t.Fatal(e)
		}
		return v
	}
}

func TestChartFactorEvidence(t *testing.T) {
	const code = "300750.SZ"
	rows := [][]any{
		{code, "20261209", 20., 20., 20., 20., nil, nil, 10., 20.},
		{code, "20261210", 10., 10., 10., 10., 10., nil, 10., 10.},
		{code, "20261211", 11., 11., 11., 11., 10., nil, 10., 11.},
	}
	factors := [][]any{{code, "20261209", 1.}, {code, "20261210", 2.}}
	for _, tc := range []struct {
		name      string
		reference any
		err       error
		adjusted  bool
	}{
		{"confirmed", 10., nil, true}, {"unknown", nil, nil, false}, {"changed", 9., nil, false}, {"unavailable", 10., errors.New("unavailable"), false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rows[2][6] = tc.reference
			query := chartSample(t, rows, factors, tc.err)
			for _, adj := range []string{"qfq", "hfq"} {
				v := query(adj)
				bars := v["bars"].([]obj)
				if tc.adjusted {
					if v["adjust"] != adj || (adj == "qfq" && (bars[0]["close"] != 10. || v["factorDate"] != "20261211")) || (adj == "hfq" && bars[2]["close"] != 22.) {
						t.Fatal(v["adjust"], v["factorDate"], bars)
					}
				} else if v["adjust"] != "none" || v["factorDate"] != "" || !strings.Contains(str(v["partialNote"]), "不复权") || !bytes.Equal(toJSON(bars), toJSON(query("none")["bars"])) {
					t.Fatal("unlabelled or mixed", v["adjust"], bars)
				}
			}
		})
	}
}

func TestChartPartialPrices(t *testing.T) {
	var rows [][]any
	for i := 0; i < 80; i++ {
		price := float64(i + 11)
		rows = append(rows, []any{"300750.SZ", shift("20261211", i-79), price, price + 1, price - 1, price, price - 1, nil, 10., price})
	}
	rows[42][6] = nil
	rows[48][3] = nil
	rows[55][5] = nil
	v := chartSample(t, rows, nil, nil)("none")
	bars := v["bars"].([]obj)
	lines := v["series"].(studies.Lines)
	if len(bars) != 80 || bars[42]["pct"] != nil || lines["macd"]["dif"][42] == nil || bars[48]["high"] != nil || lines["ma"]["s1"][48] == nil || bars[48]["pct"] == nil {
		t.Fatal("dependent fields", bars[42], bars[48])
	}
	if bars[55]["priceGap"] != true || bars[55]["close"] != nil || bars[55]["day"] != iso(str(rows[55][1])) || bars[55]["openPct"] == nil || lines["ma"]["s1"][59] != nil || lines["ma"]["s1"][60] == nil || lines["macd"]["dif"][56] != nil || lines["vol"]["ma1"][55] == nil {
		t.Fatal("price gap", bars[55])
	}
}

func TestAdjustedGapKeepsReferenceScale(t *testing.T) {
	const code = "300750.SZ"
	v := chartSample(t, [][]any{
		{code, "20261210", 22., 24., 20., nil, 20., nil, 10., 20.},
		{code, "20261211", 11., 11., 11., 11., 10., nil, 10., 11.},
	}, [][]any{{code, "20261210", 1.}, {code, "20261211", 2.}}, nil)("qfq")
	b := v["bars"].([]obj)[0]
	if b["open"] != 11. || b["preClose"] != 20. || b["pct"] != nil || b["openPct"] != 10. || b["amp"] != 20. {
		t.Fatal(b)
	}
}

func TestMinuteGapFields(t *testing.T) {
	const day, code = "20261211", "300750.SZ"
	old := mem
	mem = map[string]*entry{}
	t.Cleanup(func() { mem = old })
	p := params{"ts_code": code, "freq": "1min", "start_date": iso(day) + " 09:00:00", "end_date": iso(day) + " 09:33:00"}
	memo("chart-table:stk_mins"+string(toJSON(p))+chartMinuteFields, time.Minute, func() (table, error) {
		return table{Items: [][]any{
			{code, iso(day) + " 09:30:00", 10., 10., 10., 10., 100., 1000.},
			{code, iso(day) + " 09:31:00", 10., 10., 10., nil, 100., 1000.},
			{code, iso(day) + " 09:32:00", 10., 10., 10., 10., nil, 1000.},
			{code, iso(day) + " 09:33:00", 10., 10., 10., 10., 100., 1000.},
		}}, nil
	})
	memo("bands"+day, time.Minute, func() (table, error) { return table{}, nil })
	v, err := workQuery([]string{day, "20261210"}, day, url.Values{"view": {"minute"}, "code": {code}, "until": {"09:33"}})
	if err != nil {
		t.Fatal(err)
	}
	r := v["rows"].([]obj)
	if len(r) != 4 || r[1]["time"] != "09:31" || r[1]["close"] != nil || r[1]["avg"] != 10. || r[2]["vol"] != nil || r[2]["close"] != 10. || r[3]["avg"] != 10. || v["prev"] != nil {
		t.Fatal(v)
	}
}

func TestChartQuoteWithoutMarketDay(t *testing.T) {
	chartHistoryTest(t)
	old := mem
	mem = map[string]*entry{}
	t.Cleanup(func() { mem = old })
	const day, code = "20261211", "300750.SZ"
	v, err := stock([]string{day, "20261210"}, day, code, url.Values{})
	if err != nil {
		t.Fatal(err)
	}
	q, ok := v["quote"].(obj)
	if !ok || q["code"] != code || q["close"] != v["bars"].([]obj)[len(v["bars"].([]obj))-1]["close"] || q["pool"] != nil || mem["day"+day] != nil {
		t.Fatal("quote must not start or require market aggregation", q)
	}
}
