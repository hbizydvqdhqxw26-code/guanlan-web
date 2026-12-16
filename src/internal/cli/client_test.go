package cli

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

func invoke(addr string, web bool, args ...string) (int, string, string) {
	var out, diag bytes.Buffer
	code := Run(args, addr, web, &out, &diag)
	return code, out.String(), diag.String()
}

func TestPagingAndCompatibility(t *testing.T) {
	for _, tc := range []struct{ args, key, value string }{
		{"trend panels=1", "panels", "1"},
		{"scan", "limit", "20"},
		{"scan --top 50", "limit", "50"},
		{"scan --tail 2", "whole", "1"},
		{"scan --limit 10 --tail 2", "limit", "10"},
		{"scan --offset 5 --tail 2", "limit", "20"},
	} {
		q, _, err := parse(strings.Fields(tc.args), DefaultAddress, true)
		if err != nil || q.params.Get(tc.key) != tc.value {
			t.Fatal(tc, err, q.params)
		}
	}
}

func TestLocalCommands(t *testing.T) {
	for _, args := range [][]string{nil, {"--version"}, {"--help"}, {"-h"}, {"-v"}} {
		if code, out, diag := invoke("offline", false, args...); code != 0 || out == "" || diag != "" {
			t.Fatal(args, code, out, diag)
		}
	}
	for _, spec := range commands {
		for _, args := range [][]string{{"help", spec.name}, {spec.name, "--help"}} {
			if code, out, diag := invoke("offline", false, args...); code != 0 || !strings.Contains(out, spec.desc) || diag != "" {
				t.Fatal(args, code, out, diag)
			}
		}
	}
	for _, s := range []string{"serve", "history-data status", "archive save=1", "--port 0 market", "stats --port 65536", "quote", "quote 300750.xxx", "members", "market --date", "market date=20261211 --date 20261215", "market --tail -1", "market --top 1 --tail 1", "overview --format x", "scan --view table", "market --timeout 0", "desk --typo foo", "--version serve", "--help typo"} {
		rc, out, diag := invoke(DefaultAddress, false, strings.Fields(s)...)
		if rc != 2 || out != "" || !json.Valid([]byte(diag)) {
			t.Fatal(s, rc, out, diag)
		}
	}
	if _, _, err := parse([]string{"archive", "save=1", "--port", "27000"}, DefaultAddress, true); err == nil {
		t.Fatal("archive target override")
	}
}

func local(t *testing.T, handler http.HandlerFunc) string {
	t.Helper()
	s := httptest.NewServer(handler)
	t.Cleanup(s.Close)
	return strings.TrimPrefix(s.URL, "http://")
}

func TestEvidence(t *testing.T) {
	var n atomic.Int64
	addr := local(t, func(w http.ResponseWriter, r *http.Request) {
		n.Add(1)
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		p := r.URL.Query()
		if r.Method != "GET" {
			t.Error(r.Method)
		}
		switch r.URL.Path {
		case "/api/pulse":
			fmt.Fprint(w, `{"previous":"20261215","rows":null,"previousRows":[{"time":"14:59"},{"time":"15:00"}],"previousSource":"实采","unavailable":"缺当天"}`)
		case "/api/stats":
			fmt.Fprintf(w, `{"pid":42,"help":"隔离验收 观澜 Web http://%s","feed":{"available":false}}`, r.Host)
		case "/api/observe":
			if p.Get("panels") != "1" || p.Get("asof") != "a + b" {
				t.Error(p)
			}
			fmt.Fprint(w, `{"at":"a + b","market":{"up":0,"median":null,"coverage":{"missing":23},"items":[1]},"emotion":{"missing":["U"]},"indices":[],"sampleOnly":true,"feed":{"stale":true,"stockError":"bad"}}`)
		case "/api/desk":
			if p.Get("view") != "members" || p.Get("board") != "BK1033.DC" {
				t.Error(p)
			}
			fmt.Fprint(w, `{"anchor":"20261210","distribution":{"known":0},"packet":{"data":{"rows":[{"name":"电,池","code":"X","price":null,"updated":false,"comparable":false,"sourceTime":"13:58"}]}}}`)
		case "/api/screen":
			if p.Get("view") != "table" {
				t.Error(p)
			}
			if p.Has("codes") && p.Get("codes") != "300750.SZ,000001.SZ" {
				t.Error(p)
			}
			fmt.Fprint(w, `{"count":25,"offset":2,"unknown":1,"miss":2,"decisions":{"Y":{"state":"unknown"}},"rows":[{"code":"X","amount":9007199254740993,"_proof":[1]}]}`)
		case "/api/chart":
			fmt.Fprint(w, `{"bars":[{"day":"d1"},{"day":"d2","unfinished":true}],"series":{"macd":{"hist":[null,1.2300]}},"partialNote":"gap"}`)
		default:
			t.Errorf("unexpected %s", r.URL)
		}
	})
	for i, c := range []struct{ args, want string }{
		{"pulse --panels 1 --side previous --tail 1", `"time":"15:00"|"path":"previousRows"|"previousSource":"实采"|"unavailable":"缺当天"`},
		{"doctor", "\"connected\":true|\"feedAvailable\":false|\"isolated\":true"},
		{"overview --asof a~+~b", "\"up\":0|\"median\":null|\"missing\":23|\"sampleOnly\":true|\"stale\":true|\"stockError\":\"bad\""},
		{"members --board bk1033 --columns price", "\"updated\":false|\"comparable\":false|\"price\":null|\"sourceTime\":\"13:58\"|\"known\":0"},
		{"scan --limit 1", "9007199254740993|\"truncated\":true|\"offset\":2|\"unknown\":1|\"state\":\"unknown\""},
		{"quote 300750.sz,000001.SZ --columns amount", "9007199254740993|\"_proof\":[1]"},
		{"chart --code 300750.SZ --path series.macd.hist --tail 1", "\"unfinished\":true|\"day\":\"d2\"|\"value\":1.2300|\"start\":1|\"partialNote\":\"gap\""},
	} {
		args := strings.Fields(c.args)
		for j := range args {
			args[j] = strings.ReplaceAll(args[j], "~", " ")
		}
		rc, out, diag := invoke(addr, false, args...)
		if rc != 0 || diag != "" || !json.Valid([]byte(out)) || n.Load() != int64(i+1) {
			t.Fatal(c, rc, out, diag, n.Load())
		}
		for _, v := range strings.Split(c.want, "|") {
			if !strings.Contains(out, v) {
				t.Fatal(c.args, v, out)
			}
		}
	}
	for _, format := range []string{"table", "csv"} {
		rc, out, diag := invoke(addr, false, "members", "--board=BK1033", "-f", format, "--columns", "name,price")
		if rc != 0 || diag != "" {
			t.Fatal(rc, out, diag)
		}
		if format == "csv" {
			r, err := csv.NewReader(strings.NewReader(out)).ReadAll()
			if err != nil || len(r) != 2 || r[1][0] != "电,池" || r[1][1] != "" {
				t.Fatal(err, out)
			}
		} else if !strings.Contains(out, "—") || cells("电,池") != 5 {
			t.Fatal(out)
		}
	}
	for _, arg := range []string{"--columns=foo", "--columns=price,price", "--path=absent"} {
		if rc, out, diag := invoke(addr, false, "members", "board=BK1033", arg); rc != 1 || out != "" || !json.Valid([]byte(diag)) {
			t.Fatal(arg, rc, out, diag)
		}
	}
}

func TestBadTransportAndHTTP(t *testing.T) {
	var follow atomic.Bool
	addr := local(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/stats":
			fmt.Fprint(w, "{}")
		case "/api/indices":
			http.Redirect(w, r, "/trap", 302)
		case "/trap":
			follow.Store(true)
		case "/api/market":
			w.WriteHeader(422)
			fmt.Fprint(w, `{"error":"版本过期","retryable":false}`)
		case "/api/sentiment":
			fmt.Fprint(w, "{")
		case "/api/pulse":
			w.Header().Set("Content-Type", "text/html")
			fmt.Fprint(w, "{}")
		case "/api/cycle":
			<-r.Context().Done()
		case "/api/archive":
			if r.Method != "POST" || r.Header.Get("Origin") != "http://"+r.Host || r.Header.Get("X-Guanlan") != "archive" {
				t.Error(r.Method, r.Header)
			}
			fmt.Fprint(w, "{}")
		}
	})
	for _, route := range []string{"doctor", "indices", "sentiment", "pulse", "cycle"} {
		rc, out, diag := invoke(addr, false, route, "--timeout", "1")
		if rc != 3 || out != "" || !json.Valid([]byte(diag)) || follow.Load() {
			t.Fatal(route, rc, out, diag)
		}
	}
	for _, web := range []bool{false, true} {
		rc, out, diag := invoke(addr, web, "market")
		if rc != 1 || !strings.Contains(out+diag, "\"retryable\":false") || web != (out != "") || web == (diag != "") {
			t.Fatal(rc, out, diag)
		}
	}
	if rc, out, diag := invoke(addr, true, "archive", "save=1"); rc != 0 || out != "{}\n" || diag != "" {
		t.Fatal(rc, out, diag)
	}
}

func TestLiveBatchStatus(t *testing.T) {
	for _, tc := range []struct {
		stamp                    string
		stale, current, mismatch bool
	}{
		{"a", false, true, false}, {"a", true, false, false}, {"b", false, false, true},
	} {
		addr := local(t, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			switch r.URL.Path {
			case "/api/screen":
				fmt.Fprint(w, `{"at":"a","live":true,"rows":[{"price":12.02,"updated":true}]}`)
			case "/api/stats":
				fmt.Fprintf(w, `{"pid":42,"help":"观澜 Web http://%s","feed":{"at":"%s","stale":%v,"available":true}}`, r.Host, tc.stamp, tc.stale)
			default:
				t.Error(r.URL)
			}
		})
		for _, args := range [][]string{{"scan"}, {"quote", "000001.SZ", "--columns", "price"}} {
			rc, out, diag := invoke(addr, false, args...)
			var s struct {
				Current        *bool
				Feed           object
				FreshnessError string
				Rows           []object
			}
			if rc != 0 || diag != "" || json.Unmarshal([]byte(out), &s) != nil || s.Current == nil || *s.Current != tc.current || len(s.Rows) != 1 || s.Rows[0]["price"] != 12.02 ||
				(s.FreshnessError != "") != tc.mismatch || (s.Feed == nil) != tc.mismatch || !tc.mismatch && s.Feed["stale"] != tc.stale {
				t.Fatal(tc, rc, out, diag)
			}
		}
	}
}

func TestConcurrentQueries(t *testing.T) {
	addr := local(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		id := r.URL.Query().Get("asof")
		if strings.HasSuffix(id, "7") {
			w.WriteHeader(422)
			fmt.Fprintf(w, `{"error":"%s"}`, id)
			return
		}
		fmt.Fprintf(w, `{"at":"%s","rows":[{"price":0},{"price":%s}]}`, id, id)
	})
	var group sync.WaitGroup
	for i := range 20 {
		group.Go(func() {
			for n := range 50 {
				id := fmt.Sprint(i*50 + n + 1)
				rc, out, diag := invoke(addr, false, "quote", "300750.SZ", "--asof", id, "--tail", "1")
				if strings.HasSuffix(id, "7") {
					if rc != 1 || out != "" || diag != "{\"error\":\""+id+"\"}\n" {
						t.Error(id, rc, out, diag)
					}
					continue
				}
				var row struct {
					At   string
					Rows []struct{ Price int }
				}
				if rc != 0 || diag != "" || json.Unmarshal([]byte(out), &row) != nil || row.At != id || len(row.Rows) != 1 || fmt.Sprint(row.Rows[0].Price) != id {
					t.Error(id, rc, out, diag)
				}
			}
		})
	}
	group.Wait()
}
