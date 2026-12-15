package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestClockWaitDoesNotGrantFuturePermission(t *testing.T) {
	sessionClock(t, func(t *testing.T) {
		time.Sleep(time.Hour*8 + 899*time.Millisecond)
		at := now()
		day := today()
		stamp := iso(day) + " 16:00:01"
		if _, ok := rowStamp(day, stamp, "已收盘", at); ok {
			t.Fatal("early acceptance")
		}
		checked := verifyClock(table{Items: [][]any{{nil, nil, stamp}}}, 2, at)
		if checked.Sub(at) != 101*time.Millisecond {
			t.Fatal(checked.Sub(at))
		}
		if _, ok := rowStamp(day, stamp, "已收盘", checked); !ok {
			t.Fatal("did not recheck after waiting")
		}
		future := iso(day) + " 16:00:05"
		if _, ok := rowStamp(day, future, "已收盘", verifyClock(table{Items: [][]any{{nil, nil, future}}}, 2, checked)); ok {
			t.Fatal("accepted future")
		}
	})
}

func TestPriorTapeReadAfterRestartAndReplayCutoff(t *testing.T) {
	old := dir
	dir = t.TempDir()
	defer func() { dir = old }()
	const day = "20261215"
	root, err := observationDir(day)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(root, 0755); err != nil {
		t.Fatal(err)
	}
	var buf []byte
	for _, tm := range []string{"09:31:00.000", "09:32:00.002", "11:31:01.000", "13:07:01.000", "15:01:00.000"} {
		ts := iso(day) + " " + tm
		buf = append(buf, toJSON(obj{"version": ts, "sampledAt": ts, "time": tm[:8], "up": 23})...)
		buf = append(buf, '\n')
	}
	if err := os.WriteFile(filepath.Join(root, "tape.jsonl"), buf, 0644); err != nil {
		t.Fatal(err)
	}
	var log tapeLog
	if n := len(log.restore(day)); n != 5 {
		t.Fatal(n, log.err)
	}
	v := panelPulse(obj{"date": "20261216", "previous": day, "cutoff": "10:00"}, []string{"20261216", day, "20261214"}, "previous")
	if v["previousSource"] != "实采" || len(v["previousRows"].([]obj)) != 3 {
		t.Fatal(v)
	}
	replay, source, err := panelCurve(day, "20261214", "09:32", nil, true)
	if err != nil || source != "实采" || len(replay) != 1 || replay[0]["time"] != "09:31:00" {
		t.Fatal(replay, source, err)
	}
}

func TestPriorFactsWhileCurrentIsPartial(t *testing.T) {
	for _, cur := range []obj{{"date": "20261215", "beforeClose": true}, {"date": "20261215", "up": 1, "total": 1, "traded": 1, "coverage": coverage{Expected: 3}}} {
		prev := obj{"date": "20261214", "up": 3, "traded": 3, "total": 3, "median": 1.2}
		v := panelMetrics(obj{"date": "20261215", "previous": "20261214", "estimated": true, "rows": []obj{cur, prev}})
		m := v["metrics"].([]obj)[0]
		if m["prev_value"] != 3 || m["delta"] != nil || m["position"] != nil {
			t.Fatal(m)
		}
	}
}

func TestSeparateIndexPriceAndAmount(t *testing.T) {
	const day = "20261215"
	req := indexRequest("000001.SH", day)
	fields := []string{"ts_code", "trade_date", "close", "pct_chg", "amount"}
	one := func(a, b, c any) table { return table{Fields: fields, Items: [][]any{{"000001.SH", day, a, b, c}}} }
	v := req.merge(day, table{}, one(nil, nil, 100.))
	if len(v.Items) != 1 || v.Items[0][4] != 100. || v.Items[0][2] != nil {
		t.Fatal(v)
	}
	v = req.merge(day, v, one(3000., 1., nil))
	v = req.merge(day, v, one(nil, nil, 120.))
	if v.Items[0][2] != 3000. || v.Items[0][3] != 1. || v.Items[0][4] != 120. {
		t.Fatal(v)
	}
}

func BenchmarkSessionTape(b *testing.B) {
	rows := make([]obj, 2400)
	for i := range rows {
		tm := time.Date(2026, 12, 15, 9, 30, 0, 0, sh).Add(time.Duration(i) * 3 * time.Second)
		rows[i] = obj{"version": tm.Format(time.DateTime), "sampledAt": tm.Format(time.DateTime), "time": tm.Format("15:04:05"), "up": i, "down": 1200, "total": 5500, "expected": 5578, "sampleOnly": true}
	}
	for b.Loop() {
		if len(sessionTape(rows, "20261215", "")) != 2400 {
			b.Fatal("lost prints")
		}
	}
}
