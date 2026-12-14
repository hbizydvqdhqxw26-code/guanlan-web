package main

import (
	"crypto/sha256"
	"hash/crc32"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"slices"
	"strings"
	"testing"
	"time"
)

// Exercise the embedded production build and the real read-only API, without
// touching the user's browser profile, service, watchlist or custom formulas.
func TestChartChrome(t *testing.T) {
	if os.Getenv("CHART_CHROME") == "" {
		t.Skip("opt-in Chrome chart operations")
	}
	chartHistoryTest(t)
	for _, mode := range []string{"history", "switch", "reference", "gap", "factor", "unchanged", "versions"} {
		t.Run(mode, func(t *testing.T) {
			old := mem
			mem = map[string]*entry{}
			defer func() { mem = old }()
			runChartChrome(t, mode)
		})
	}
}

// Shadow just one typed value for the lifetime of a Chrome case. The
// original book, checked segment bytes and the on-disk index stay intact.
func chartMissingValue(t *testing.T, code, day string, field int) bool {
	t.Helper()
	b, err := openHistory()
	if err != nil {
		t.Fatal(err)
	}
	if !b.covered(day) {
		return false
	}
	p := emptyPoint(dateID(day))
	p.Flags = 1 << field
	raw := make([]byte, recordBytes)
	p.encode(raw)
	block := seriesBlock{Count: 1, First: p.Day, Last: p.Day, CRC: crc32.ChecksumIEEE(raw)}
	// Decoded blocks are shared by filename and offset across subtests.
	seg := &historySegment{File: "fixture-" + t.Name() + "-" + day, Rows: 1, ByCode: map[string][]seriesBlock{code: {block}}}
	shadow := *b
	shadow.files = append(slices.Clone(b.files), historyFile{historySegment: seg, small: raw})
	shadow.generation += ":missing:" + day
	openBooks.Lock()
	openBooks.book = &shadow
	openBooks.Unlock()
	t.Cleanup(func() { openBooks.Lock(); openBooks.book = b; openBooks.Unlock() })
	return true
}

func runChartChrome(t *testing.T, mode string) {
	const code, day, prev = "300750.SZ", "20261211", "20261210"
	// Alter provider inputs in an isolated memory cache, never files on disk.
	switch mode {
	case "gap":
		rows, _, err := readMinuteDay(code, day, "11:00", false, false)
		if err != nil {
			t.Fatal(err)
		}
		rows.Items = slices.Clone(rows.Items)
		for i, r := range rows.Items {
			if r[1] == iso(day)+" 10:00:00" {
				rows.Items[i] = slices.Clone(r)
				rows.Items[i][5] = nil
			}
		}
		k := minuteKey{code, day, "1", false}
		slots, release := reserveMinutes([]minuteKey{k})
		old := slots[0].asset
		slots[0].asset, _ = k.merge(&minuteDay{minuteFile: minuteFile{Bars: map[string]minuteRecord{}}}, rows.Items, true, "fixture")
		slots[0].request = minuteRead{from: "09:00", through: "11:00"}
		slots[0].retry = now().Add(time.Hour)
		release()
		t.Cleanup(func() {
			slots, release := reserveMinutes([]minuteKey{k})
			slots[0].asset = old
			slots[0].retry = time.Time{}
			release()
		})
		if chartMissingValue(t, code, "20261202", histClose) {
			break
		}
		q := params{"ts_code": code, "start_date": firstHistoryDay(prev), "end_date": prev}
		raw, err := ts("daily", q, dailyFields, ttl(prev))
		if err != nil {
			t.Fatal(err)
		}
		raw.Items = slices.Clone(raw.Items)
		for i, r := range raw.Items {
			if r[1] == "20261202" {
				raw.Items[i] = slices.Clone(r)
				raw.Items[i][5] = nil
			}
		}
		memo("chart-table:daily"+string(toJSON(q))+dailyFields, time.Minute, func() (table, error) { return raw, nil })
	case "reference":
		memo("bands"+day, time.Minute, func() (table, error) { return table{}, nil })
	case "factor", "unchanged":
		b, err := openHistory()
		if err != nil {
			t.Fatal(err)
		}
		if b.covered(prev) {
			// The replay date itself can already be present in the local book.
			chartMissingValue(t, code, day, histFactor)
			memo("scan-factors:"+day, time.Minute, func() (table, error) { return table{}, nil })
			if mode == "factor" {
				chartMissingValue(t, code, prev, histFactor)
			}
			break
		}
		p := params{"ts_code": code, "start_date": firstHistoryDay(prev), "end_date": day}
		const fields = "ts_code,trade_date,adj_factor"
		a, err := ts("adj_factor", p, fields, ttl(day))
		if err != nil {
			t.Fatal(err)
		}
		a.Items = slices.DeleteFunc(slices.Clone(a.Items), func(r []any) bool { return r[1] == day || mode == "factor" && r[1] == prev })
		memo("chart-table:adj_factor"+string(toJSON(p))+fields, time.Minute, func() (table, error) { return a, nil })
	}
	www, err := fs.Sub(assets, "frontend-react/dist")
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.Handle("/", http.FileServerFS(www))
	mux.HandleFunc("/api/", api)
	mux.HandleFunc("/api/versions", versions)
	if mode == "versions" {
		// Real SSE, prices and indicators. Advance the clock over closed history.
		publish := func(hm string) {
			at := iso(day) + " " + hm + ":00"
			f := &frame{date: day, start: hm + ":00", end: hm + ":00", at: at, digest: sha256.Sum256([]byte(at))}
			stream.finish(f, nil, obj{"date": day, "phase": "盘中", "preferLive": true}, time.Second)
		}
		publish("10:30")
		mux.HandleFunc("/advance", func(w http.ResponseWriter, r *http.Request) {
			switch k := r.URL.Query().Get("k"); k {
			case "10:45", "11:00":
				publish(k)
			default:
				w.WriteHeader(400)
				return
			}
			w.WriteHeader(204)
		})
		mux.HandleFunc("/api/calendar", func(w http.ResponseWriter, r *http.Request) {
			v := session([]string{day, prev})
			v["preferLive"], v["phase"] = true, "盘中"
			w.Write(toJSON(v))
		})
		read := func(w http.ResponseWriter, r *http.Request) {
			p := r.URL.Query()
			stamp := p.Get("asof")
			if stamp == "" {
				stamp = str(feedStatus()["at"])
			}
			p.Del("asof")
			p.Set("until", stamp[11:16])
			v, e := query(strings.TrimPrefix(r.URL.Path, "/api/"), p)
			if e != nil {
				http.Error(w, e.Error(), 422)
				return
			}
			m := v.(obj)
			m["at"], m["live"] = stamp, true
			w.Write(toJSON(m))
		}
		mux.HandleFunc("/api/chart", read)
		mux.HandleFunc("/api/desk", read)
	}
	s := httptest.NewServer(mux)
	defer s.Close()
	cmd := exec.Command("node", "chart_operations.cjs", s.URL, mode)
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if e := cmd.Run(); e != nil {
		t.Fatal(e)
	}
}
