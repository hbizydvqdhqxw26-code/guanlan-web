package main

import (
	"context"
	"encoding/json"
	studies "guanlanweb/studies"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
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
	var copies sync.WaitGroup
	slots := make(chan struct{}, 8)
	for _, src := range files {
		slots <- struct{}{}
		copies.Go(func() {
			defer func() { <-slots }()
			data, e := os.ReadFile(src)
			if e == nil {
				e = os.WriteFile(filepath.Join(dir, filepath.Base(src)), data, 0600)
			}
			if e != nil {
				t.Error(e)
			}
		})
	}
	copies.Wait()
	if t.Failed() {
		t.FailNow()
	}
	jobs := []string{"simple", "complex", "recursive"}
	if os.Getenv("GUANLAN_SCREEN_BROWSER") == "1" {
		jobs = []string{"browser"}
	}
	if os.Getenv("GUANLAN_MACD_PROBE") != "" {
		jobs = []string{"continuous"}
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
			if kind == "continuous" {
				probeContinuous(t, b, dates)
				return
			}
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
				ctx, cancel := context.WithCancel(context.Background())
				done := make(chan struct{})
				go func() { defer close(done); runBoards(ctx) }()
				defer func() { cancel(); <-done }()
				exe := filepath.Join(t.TempDir(), "market.exe")
				if logs, err := exec.Command("go", "build", "-ldflags", "-X main.port="+strings.Split(server.URL, ":")[2], "-o", exe, ".").CombinedOutput(); err != nil {
					t.Fatal(err, string(logs))
				}
				out, e := exec.Command("node", "screen_workflow.cjs", server.URL, day, exe).CombinedOutput()
				t.Log(string(out))
				if e != nil {
					t.Fatal(e)
				}
				book, err := watchTransaction(nil)
				if err != nil || len(book.Boards) == 0 {
					t.Fatal(err, "no browser-created board")
				}
				v := book.Boards[0]
				last, err := readBoard(v.ID)
				if err != nil || len(last.Codes) == 0 {
					t.Fatal(err, "no members")
				}
				// Browser has exited. A fresh definition must still be run by the service.
				clone := watchChange{Kind: "board", ID: "closed_browser", Op: "create", Name: "关闭后验收", Screen: v.Screen}
				if _, err = watchTransaction(&clone); err != nil {
					t.Fatal(err)
				}
				for end := time.Now().Add(15 * time.Second); ; {
					next, err := readBoard(clone.ID)
					if err == nil && len(next.Codes) == len(last.Codes) {
						break
					}
					if time.Now().After(end) {
						t.Fatal("background execution", err)
					}
					time.Sleep(50 * time.Millisecond)
				}
				data, err := exec.Command(exe, "watch", "members="+clone.ID).CombinedOutput()
				var members memberList
				if err != nil || json.Unmarshal(data, &members) != nil || string(toJSON(members.Codes)) != string(toJSON(last.Codes)) {
					t.Fatal(err, string(data[:min(200, len(data))]))
				}
				t.Log("CLI after Chrome exit", len(members.Codes), members.Revision)
				cancel()
				<-done
				restart := exec.Command(os.Args[0], "-test.run=^TestBoardRestart$", "-test.v")
				restart.Env = append(os.Environ(), "GUANLAN_REOPEN_BOARDS="+dir)
				logs, err := restart.CombinedOutput()
				t.Log(string(logs))
				if err != nil {
					t.Fatal(err)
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

func TestBoardRestart(t *testing.T) {
	root := os.Getenv("GUANLAN_REOPEN_BOARDS")
	if root == "" {
		t.Skip("child of TestScreenLocalMarket")
	}
	dir, apiKey, mem, client = root, "offline", map[string]*entry{}, &http.Client{Transport: identityTables{}}
	b, err := openHistory()
	if err != nil || b == nil {
		t.Fatal(err)
	}
	var dates []string
	for i := len(b.index.Calendar) - 1; i >= 0; i-- {
		dates = append(dates, dateKey(b.index.Calendar[i]))
	}
	memo("calendar"+sessionDate(now()), time.Hour, func() ([]string, error) { return dates, nil })
	const id = "closed_browser"
	before, e := readBoard(id)
	if e != nil || len(before.Codes) == 0 {
		t.Fatal(e)
	}
	start, seconds := time.Now(), processSeconds()
	var memStats runtime.MemStats
	var peak uint64
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); runBoards(ctx) }()
	defer func() { cancel(); <-done }()
	for end := time.Now().Add(30 * time.Second); ; {
		runtime.ReadMemStats(&memStats)
		peak = max(peak, memStats.HeapAlloc>>20)
		after, e := readBoard(id)
		if e == nil && before.Calculated != after.Calculated {
			if before.Last != after.Last || string(toJSON(before.Codes)) != string(toJSON(after.Codes)) {
				t.Fatal("spurious re-entry")
			}
			elapsed, used, endHeap := time.Since(start), processSeconds()-seconds, memStats.HeapAlloc>>20
			runtime.GC() // checkpoint after restart, outside measured work
			runtime.ReadMemStats(&memStats)
			t.Logf("fresh process %d members wall=%v cpu=%.3f peak=%d end=%d postGC=%d steps=%d heads=%d blocked=%d", len(after.Codes), elapsed, used, peak, endHeap, memStats.HeapAlloc>>20, studies.MACDHistorySteps.Load(), studies.MACDHeadSteps.Load(), netCalls.Load())
			return
		}
		if time.Now().After(end) {
			t.Fatal(e, "restart timeout")
		}
		time.Sleep(5 * time.Millisecond)
	}
}
