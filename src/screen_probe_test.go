package main

import (
	studies "guanlanweb/studies"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

// Opt-in. Only copy cached provider responses and the typed history book.
// No provider or write to the source directory is possible.
func TestScreenLocalMarket(t *testing.T) {
	root := os.Getenv("GUANLAN_SCREEN_INPUT")
	if root == "" {
		t.Skip("set GUANLAN_SCREEN_INPUT to an existing local data directory")
	}
	oldDir, oldKey, oldMem, oldClient := dir, apiKey, mem, client
	t.Cleanup(func() { dir, apiKey, mem, client = oldDir, oldKey, oldMem, oldClient })
	dir, apiKey, mem, client = t.TempDir(), "offline", map[string]*entry{}, &http.Client{Transport: identityTables{}}
	if e := os.CopyFS(filepath.Join(dir, "history-v1"), os.DirFS(filepath.Join(root, "history-v1"))); e != nil {
		t.Fatal(e)
	}
	files, e := filepath.Glob(filepath.Join(root, "*.gz"))
	if e != nil {
		t.Fatal(e)
	}
	for _, src := range files {
		in, e := os.Open(src)
		if e != nil {
			t.Fatal(e)
		}
		out, e := os.Create(filepath.Join(dir, filepath.Base(src)))
		if e != nil {
			in.Close()
			t.Fatal(e)
		}
		_, e = io.Copy(out, in)
		in.Close()
		err := out.Close()
		if e != nil || err != nil {
			t.Fatal(e, err)
		}
	}
	jobs := []string{"simple", "complex", "recursive"}
	if os.Getenv("GUANLAN_SCREEN_BROWSER") == "1" {
		jobs = []string{"browser"}
	}
	for _, kind := range jobs {
		t.Run(kind, func(t *testing.T) {
			mem = map[string]*entry{}
			runtime.GC()
			t.Cleanup(func() {
				openBooks.Lock()
				defer openBooks.Unlock()
				if book := openBooks.book; book != nil && book.root == filepath.Join(dir, historyFolder) {
					for _, f := range book.files {
						if f.file != nil {
							f.file.Close()
						}
					}
					openBooks.path, openBooks.book = "", nil
				}
			})
			startBook := time.Now()
			b, e := openHistory()
			if e != nil || b == nil {
				t.Fatal(e)
			}
			dates := make([]string, 0, len(b.index.Calendar))
			for i := len(b.index.Calendar) - 1; i >= 0; i-- {
				dates = append(dates, dateKey(b.index.Calendar[i]))
			}
			day := dates[0]
			if kind == "browser" {
				memo("calendar"+sessionDate(now()), time.Hour, func() ([]string, error) { return dates, nil })
				www, _ := fs.Sub(assets, "frontend-react/dist")
				mux := http.NewServeMux()
				mux.HandleFunc("GET /api/", api)
				mux.HandleFunc("GET /api/versions", versions)
				mux.HandleFunc("POST /api/archive", api)
				mux.HandleFunc("POST /api/watch", toggleWatch)
				mux.HandleFunc("POST /api/indicator", customAPI)
				mux.Handle("GET /", http.FileServerFS(www))
				server := httptest.NewServer(mux)
				defer server.Close()
				out, e := exec.Command("node", "screen_workflow.cjs", server.URL, day).CombinedOutput()
				t.Log(string(out))
				if e != nil {
					t.Fatal(e)
				}
				return
			}
			t.Log("index", time.Since(startBook))
			expr := map[string]string{"simple": "close > open", "complex": "ma(close,5) > ma(close,20) and volume > ref(ma(volume,5),1) and count(close > open,10) >= 4", "recursive": "macd_dif() > macd_dea()"}[kind]
			args := url.Values{"view": {"table"}, "whole": {"1"}, "fields": {"code,name,price,change_pct,amount,fx1"}, "formulas": {string(toJSON([]obj{{"id": "fx1", "kind": "bool", "expr": expr}}))}, "where": {`{"any":[{"all":[{"field":"fx1","eq":true}]}]}`}}
			var hash any
			for i := 0; i < 2; i++ {
				var a, z runtime.MemStats
				runtime.ReadMemStats(&a)
				n, r, k, l := netCalls.Load(), reads.Load(), historyBlockReads.Load(), studies.LineBuilds()
				start := time.Now()
				out, err := screenTable(dates, day, args)
				if err != nil {
					t.Fatal(err)
				}
				bytes := len(toJSON(out))
				elapsed := time.Since(start)
				runtime.ReadMemStats(&z)
				t.Logf("%s %s round=%d duration=%v bytes=%d scope=%v hit=%v unknown=%v miss=%v incomplete=%v blocked=%d gzip=%d blocks=%d lines=%d allocMiB=%.1f heapMiB=%.1f error=%v historyError=%v history=%v", kind, day, i, elapsed, bytes, out["scopeCount"], out["count"], out["unknown"], out["miss"], out["directoryIncomplete"], netCalls.Load()-n, reads.Load()-r, historyBlockReads.Load()-k, studies.LineBuilds()-l, float64(z.TotalAlloc-a.TotalAlloc)/1048576, float64(z.HeapAlloc)/1048576, out["error"], out["historyError"], out["history"])
				if out["scopeCount"].(int) < 5000 || out["count"].(int) == 0 || i > 0 && hash != out["listHash"] {
					t.Fatal("invalid market sample")
				}
				hash = out["listHash"]
			}
		})
	}
}
