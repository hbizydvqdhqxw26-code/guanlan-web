package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

type identityTables map[string]table

func (tables identityTables) RoundTrip(req *http.Request) (*http.Response, error) {
	if req.Method == "GET" {
		return nil, fmt.Errorf("no Beijing fixture")
	}
	defer req.Body.Close()
	var query struct {
		Name   string `json:"api_name"`
		Params params
		Fields string
	}
	if err := json.NewDecoder(req.Body).Decode(&query); err != nil {
		return nil, err
	}
	data, ok := tables[query.Name+query.Params["list_status"]]
	if !ok {
		return nil, fmt.Errorf("%s unavailable", query.Name)
	}
	data.Fields = strings.Split(query.Fields, ",")
	body := toJSON(obj{"code": 0, "data": data})
	return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(bytes.NewReader(body))}, nil
}

func identitySample(t *testing.T, day string) identityTables {
	t.Helper()
	oldDir, oldKey, oldMem, oldClient := dir, apiKey, mem, client
	t.Cleanup(func() { dir, apiKey, mem, client = oldDir, oldKey, oldMem, oldClient })
	tables := identityTables{
		"stock_basicL": {Items: [][]any{{"300750.SZ", nil, nil, nil, nil, "20180611", "L", "SZSE", nil}, {"000001.SZ", "平安银行", nil, nil, nil, "19910403", "L", "SZSE", nil}}},
		"stock_basicD": {Items: [][]any{{"688496.SH", "20220101", day}}},
		"suspend_d":    {},
		"stk_limit":    {Items: [][]any{{"300750.SZ", day, 200., 240., 160.}, {"000001.SZ", day, 10., 11., 9.}}},
		"daily":        {Items: [][]any{{"300750.SZ", day, 201., 207., 200., 206.34, nil, nil, 123., 12345.}, {"000001.SZ", day, 10., 11., 10., 11., nil, nil, 100., 110.}}},
	}
	dir, apiKey, mem, client = t.TempDir(), "test", map[string]*entry{}, &http.Client{Transport: tables}
	memo("dailyBasic:"+day, time.Minute, func() (table, error) { return table{}, nil })
	memo("pools"+day, time.Minute, func() (poolSet, error) { return poolSet{}, nil })
	return tables
}

func TestListingScope1a(t *testing.T) {
	const day = "20261211"
	for _, test := range []struct {
		name    string
		row     []any
		partial bool
	}{
		{"pre-listing", []any{"301639.SZ", nil, nil, nil, nil, nil, "UN", "SZSE", nil}, false},
		{"future", []any{"301639.SZ", nil, nil, nil, nil, "20261215", "L", "SZSE", nil}, false},
		{"B share", []any{"200002.SZ", nil, nil, nil, nil, "19930401", "L", "SZSE", nil}, false},
		{"short", []any{"000002.SZ"}, true},
		{"same page duplicate", []any{"300750.SZ", nil, nil, nil, nil, "20180611", "L", "SZSE", nil}, true},
		{"exchange", []any{"000002.SZ", nil, nil, nil, nil, "19910403", "L", "SSE", nil}, true},
		{"invalid date", []any{"000002.SZ", nil, nil, nil, nil, "20260229", "L", "SZSE", nil}, true},
	} {
		t.Run(test.name, func(t *testing.T) {
			tables := identitySample(t, day)
			tables["stock_basicL"] = table{Items: append(tables["stock_basicL"].Items, test.row)}
			actual, err := identities(day)
			if err != nil || len(actual.listed) != 2 || !actual.listed["300750.SZ"] || !actual.listed["000001.SZ"] {
				t.Fatalf("scope %v: %v", actual, err)
			}
			if actual.directoryIncomplete != test.partial || (actual.skipped > 0) != test.partial {
				t.Fatalf("directory coverage: %+v", actual)
			}
			data, err := dayFor(day)
			if err != nil || len(data.Rows) != 2 || data.Rows[0].Close != 206.34 || data.Summary["sampleOnly"] != test.partial {
				t.Fatalf("day %v: %v", data, err)
			}
		})
	}
	t.Run("conflicting lifecycle", func(t *testing.T) {
		tables := identitySample(t, day)
		rows := tables["stock_basicL"].Items
		tables["stock_basicL"] = table{Items: append(rows, []any{"000001.SZ", nil, nil, nil, nil, "20261215", "L", "SZSE", nil}, rows[1])}
		actual, err := identities(day)
		if err != nil || len(actual.listed) != 1 || !actual.listed["300750.SZ"] || !actual.directoryIncomplete {
			t.Fatalf("conflicting identities: %+v %v", actual, err)
		}
	})
	t.Run("repeated page", func(t *testing.T) {
		tables := identitySample(t, day)
		rows := make([][]any, 5000)
		for index := range rows {
			rows[index] = []any{fmt.Sprintf("%06d.SZ", index+1), nil, nil, nil, nil, "20180611", "L", "SZSE", nil}
		}
		tables["stock_basicL"] = table{Items: rows}
		if _, err := catalog(); err == nil || !strings.Contains(err.Error(), "分页重复") {
			t.Fatalf("repeated page: %v", err)
		}
	})
}

func TestIndependentQuotes1a(t *testing.T) {
	const day = "20261211"
	t.Run("bands", func(t *testing.T) {
		tables := identitySample(t, day)
		bands := tables["stk_limit"].Items
		tables["stk_limit"] = table{Items: append(bands, bands[1], []any{"000002.SZ", day, 12., 13.2, 10.8}, []any{"300750.SZ", "20261210", 222., 233., 200.}, []any{nil})}
		actual, err := identities(day)
		if err != nil || len(actual.listed) != 2 || mem["bands"+day] != nil {
			t.Fatalf("identities read bands: %v", err)
		}
		data, err := dayFor(day)
		if err != nil || len(data.Rows) != 2 || data.Rows[0].Prev != 200 || !data.Rows[1].NoPct || data.Rows[1].Close != 11 {
			t.Fatalf("prices %v: %v", data, err)
		}
	})
	t.Run("no bands", func(t *testing.T) {
		tables := identitySample(t, day)
		delete(tables, "stk_limit")
		data, err := dayFor(day)
		if err != nil || len(data.Rows) != 2 || !data.Rows[0].NoPct || data.Rows[0].Close != 206.34 || data.Rows[0].Code != "300750.SZ" {
			t.Fatalf("no reference: %v %v", data, err)
		}
	})
	t.Run("suspensions", func(t *testing.T) {
		tables := identitySample(t, day)
		delete(tables, "suspend_d")
		actual, err := identities(day)
		if err != nil || len(actual.listed) != 2 || actual.suspended != nil {
			t.Fatalf("scope %v: %v", actual, err)
		}
		data, cv, err := observedDaily(day)
		if err != nil || len(data.Items) != 2 || !cv.SuspensionUnknown || cv.err() == nil {
			t.Fatalf("suspension unknown: %v %v", cv, err)
		}
	})
	t.Run("duplicates", func(t *testing.T) {
		tables := identitySample(t, day)
		rows := tables["daily"].Items
		tables["daily"] = table{Items: append(rows, rows[1])}
		data, err := dayFor(day)
		if err != nil || len(data.Rows) != 1 || data.Rows[0].Code != "300750.SZ" || data.Summary["sampleOnly"] != true || dailyRecord(day, "000001.SZ") != nil {
			t.Fatalf("day %v: %v", data, err)
		}
	})
	t.Run("invalid daily rows", func(t *testing.T) {
		tables := identitySample(t, day)
		rows := tables["daily"].Items
		rows[1][3] = 9.
		tables["daily"] = table{Items: append(rows, []any{"600000.SH"})}
		data, cv, err := observedDaily(day)
		if err != nil || len(data.Items) != 2 || data.Items[0][0] != "300750.SZ" || data.Items[1][3] != nil || data.Items[1][5] != 11. || cv.Invalid != 2 || cv.err() == nil {
			t.Fatalf("invalid daily: %v %v", cv, err)
		}
	})
	t.Run("truncated directory", func(t *testing.T) {
		tables := identitySample(t, day)
		tables["stock_basicL"] = table{Items: tables["stock_basicL"].Items[:1], Has_more: true}
		if _, err := catalog(); err == nil {
			t.Fatal("truncated page accepted")
		}
		value := stockQuote(day, "300750.SZ")
		if value["code"] != "300750.SZ" || value["close"] != 206.34 || value["referencePrice"] != 200.0 || value["referenceSource"] != "stk_limit.pre_close" {
			t.Fatalf("single quote without catalog: %v", value)
		}
		data, err := dayFor(day)
		if err != nil || len(data.Rows) != 2 || data.Summary["sampleOnly"] != true {
			t.Fatalf("day %v: %v", data, err)
		}
	})
}

func TestSTScope1a(t *testing.T) {
	const day = "20261211"
	tables := identitySample(t, day)
	tables["stock_st"] = table{Items: [][]any{{"000001.SZ", day}, {"000002.SZ", "20261210"}, {nil}}}
	known, err := stockST(day)
	if err == nil || len(known) != 1 || !known["000001.SZ"] {
		t.Errorf("partial ST: %v %v", known, err)
	}
	partial := frame{date: day, st: known, stPartial: err != nil, rows: []quote{{Code: "000001.SZ", Prev: 10, High: 11, Close: 11, Pct: 10}, {Code: "300750.SZ", Prev: 200, High: 240, Close: 240, Pct: 20}}}
	partial.enrich(nil, tables["stk_limit"])
	if partial.rows[0].Pool != "" || partial.rows[1].Pool != "zt" || partial.sent["stIncomplete"] != true || partial.stats["stIncomplete"] != true {
		t.Fatalf("ST exclusion: %v %v", partial.rows, partial.sent)
	}
	missing := frame{date: day, rows: []quote{{Code: "000001.SZ", Prev: 10, High: 11, Close: 11, Pct: 10}}}
	missing.enrich(nil, tables["stk_limit"])
	if missing.rows[0].Pool != "zt" || missing.sent["sampleOnly"] != true || missing.sent["stIncomplete"] != true {
		t.Fatalf("no ST: %v", missing.sent)
	}
}
