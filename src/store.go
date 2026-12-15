package main

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"log"
	"maps"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"sync"
	"sync/atomic"
	"time"
)

var dir string
var sh = time.FixedZone("CST", 8*3600)

var now = func() time.Time { return time.Now().In(sh) }

func today() string { return now().Format("20060102") }
func shift(day string, n int) string {
	t, _ := time.Parse("20060102", day)
	return t.AddDate(0, 0, n).Format("20060102")
}
func iso(day string) string { return day[:4] + "-" + day[4:6] + "-" + day[6:] }
func parallel(fs ...func()) {
	var wg sync.WaitGroup
	for _, f := range fs {
		wg.Add(1)
		go func() { defer wg.Done(); f() }()
	}
	wg.Wait()
}

var hits, reads, builds, joins atomic.Int64

type entry struct {
	ready       chan struct{}
	data        any
	err         error
	until, used time.Time
}

var mu sync.Mutex
var mem = map[string]*entry{}

// Reuse a completed, unexpired projection without starting a different query.
func published[T any](key string) (T, bool) {
	mu.Lock()
	defer mu.Unlock()
	if e := mem[key]; e != nil && e.err == nil && time.Now().Before(e.until) {
		v, ok := e.data.(T)
		return v, ok
	}
	var zero T
	return zero, false
}

// A bounded working set of immutable computations. Concurrent tabs wait on the same result.
func memo[T any](key string, ttl time.Duration, f func() (T, error)) (T, error) {
	mu.Lock()
	now := time.Now()
	if e := mem[key]; e != nil && (e.until.IsZero() || now.Before(e.until)) {
		e.used = now
		if e.until.IsZero() {
			joins.Add(1)
		} else {
			hits.Add(1)
		}
		mu.Unlock()
		<-e.ready
		return e.data.(T), e.err
	}
	// Live frames have distinct keys. Drop expired sections on insertion
	// instead of holding their full markets until all 80 slots fill.
	maps.DeleteFunc(mem, func(_ string, v *entry) bool {
		return !v.until.IsZero() && !now.Before(v.until)
	})
	for len(mem) >= 80 {
		var first string
		for k, v := range mem {
			if v.until.IsZero() {
				continue
			}
			if first == "" || v.used.Before(mem[first].used) {
				first = k
			}
		}
		if first == "" {
			break
		}
		delete(mem, first)
	}
	e := &entry{ready: make(chan struct{})}
	mem[key] = e
	mu.Unlock()
	v, err := f()
	if err != nil {
		ttl = 20 * time.Second
	}
	mu.Lock()
	e.data = v
	e.err = err
	e.used = time.Now()
	e.until = e.used.Add(ttl)
	close(e.ready)
	mu.Unlock()
	return v, err
}
func save(path string, b []byte) error {
	file, e := os.CreateTemp(dir, "write-*")
	if e != nil {
		return e
	}
	defer os.Remove(file.Name())
	w, _ := gzip.NewWriterLevel(file, gzip.BestSpeed)
	_, e = w.Write(b)
	if err := w.Close(); e == nil {
		e = err
	}
	if err := file.Close(); e == nil {
		e = err
	}
	if e != nil {
		return e
	}
	return os.Rename(file.Name(), path)
}
func cachePath(key string) string {
	hash := sha256.Sum256([]byte(key))
	return filepath.Join(dir, fmt.Sprintf("%x.gz", hash[:16]))
}
func readCached[T any](path string, ttl time.Duration) (T, bool) {
	if s, e := os.Stat(path); e == nil && (ttl == 0 || time.Since(s.ModTime()) < ttl) {
		var x T
		if b, e := os.ReadFile(path); e == nil {
			if r, e := gzip.NewReader(bytes.NewReader(b)); e == nil {
				defer r.Close()
				if json.NewDecoder(r).Decode(&x) == nil {
					reads.Add(1)
					return x, true
				}
			}
		}
	}
	var zero T
	return zero, false
}
func cached[T any](key string, ttl time.Duration, f func() (T, error)) (T, error) {
	path := cachePath(key)
	if x, ok := readCached[T](path, ttl); ok {
		return x, nil
	}
	v, e := f()
	if e == nil {
		if err := save(path, toJSON(v)); err != nil {
			log.Print("缓存未写入 ", err)
		}
	}
	return v, e
}

var errPartialPage = fmt.Errorf("分页尚未完成")

// Page by the number of rows actually delivered. Keep a validated prefix
// when a later page fails or an endpoint ignores the cursor.
func requestPages(name string, p params, fields string) (table, error) {
	limit := rowLimit(name)
	var out table
	seen := map[[32]byte]bool{}
	for page := 0; page < 32; page++ {
		args := p
		if page > 0 {
			args = maps.Clone(p)
			args["offset"] = strconv.Itoa(len(out.Items))
			args["limit"] = strconv.Itoa(limit)
		}
		part, e := request(name, args, fields)
		if e == nil && fields != "" && strings.Join(part.Fields, ",") != fields {
			e = fmt.Errorf("%s 字段顺序异常", name)
		}
		if e != nil {
			if len(out.Items) == 0 {
				return table{}, e
			}
			break
		}
		if page == 0 {
			out.Fields = part.Fields
		}
		if len(part.Items) == 0 {
			if page == 0 {
				out.Has_more = part.Has_more
			}
			return out, nil
		}
		if page > 0 || part.Has_more || len(part.Items) >= limit {
			hash := sha256.Sum256(toJSON(part.Items))
			if seen[hash] {
				break
			}
			seen[hash] = true
		}
		out.Items = append(out.Items, part.Items...)
		out.Has_more = part.Has_more || len(part.Items) >= limit
		if !out.Has_more {
			return out, nil
		}
	}
	return out, nil
}

func ts(name string, p params, fields string, ttl time.Duration) (table, error) {
	if strings.HasPrefix(name, "rt_") {
		// The quote writer owns snapshots. Other realtime calls are closed-minute requests.
		return memo("rt:"+name+string(toJSON(p))+fields+now().Format("200601021504"), time.Minute, func() (table, error) {
			v, e := direct(name, p, fields)
			if e != nil {
				return table{}, e
			}
			if len(v.Items) == 0 || strings.Join(v.Fields, ",") != fields {
				return table{}, fmt.Errorf("%s 空结果或字段异常", name)
			}
			return v, nil
		})
	}
	if t, ok := settledTable(name, p, fields); ok {
		return t, nil
	}
	datasetReads.add(name)
	miss := false
	load := func() (table, error) {
		miss = true
		v, e := requestPages(name, p, fields)
		if e != nil {
			return table{}, e
		}
		if name == "daily" {
			v.Received = now().Format(time.DateTime)
		}
		if len(v.Items) == 0 && (name != "suspend_d" || v.Has_more) {
			return v, fmt.Errorf("%s 暂无记录 %v", name, p)
		}
		if v.Has_more && name != "moneyflow_dc" && name != "index_daily" && !(p["trade_date"] != "" && (name == "daily" || name == "suspend_d" || name == "limit_list_d")) {
			return v, fmt.Errorf("%s 分页未完成", name)
		}
		if name == "moneyflow_dc" || name == "index_daily" || name == "stock_basic" && p["list_status"] == "D" || p["trade_date"] != "" && (name == "limit_list_d" || name == "daily" || name == "stock_st" || name == "stk_limit" || name == "suspend_d") {
			return v, nil
		}
		for _, r := range v.Items {
			if len(r) != len(v.Fields) {
				return v, fmt.Errorf("%s 返回残行", name)
			}
		}
		return v, nil
	}
	// The producer alone writes today's official cross-sections and
	// per-instrument closing windows to the same cache used by history.
	key := "ts2" + closeRequest{name, p, fields}.key()
	if closingRequest(name, p, fields) {
		// A chart can reopen after the day's last sweep. Keep the last
		// accepted version available even before the next maintenance pass.
		if saved, ok := readCached[table](cachePath(key), 0); ok && strings.Join(saved.Fields, ",") == fields && len(saved.Items) > 0 {
			return saved, nil
		}
		return load()
	}
	// A truncated roster supplies positive evidence only. It cannot become
	// the permanent answer to a historical request.
	result, err := cached(key, ttl, func() (table, error) {
		v, e := load()
		if e == nil && v.Has_more {
			return v, errPartialPage
		}
		return v, e
	})
	if err == errPartialPage {
		err = nil
	}
	if !miss && err == nil {
		rawHits.add(name)
	}
	return result, err
}
func ttl(d string) time.Duration {
	if d >= today() {
		return 10 * time.Minute
	}
	return 0
}
func str(v any) string               { s, _ := v.(string); return s }
func num(v any) float64              { n, _ := v.(float64); return n }
func round(n float64, i int) float64 { p := math.Pow10(i); return math.Round(n*p) / p }

func rowLimit(name string) int {
	maxRows := 6000
	switch name {
	case "stk_limit":
		maxRows = 5800
	case "suspend_d", "dc_index", "limit_list_ths":
		maxRows = 5000
	case "stock_st", "bse_mapping":
		maxRows = 1000
	case "stk_premarket", "moneyflow_dc", "dc_member", "stk_mins":
		maxRows = 8000
	case "bak_basic":
		maxRows = 7000
	case "limit_list_d":
		maxRows = 2500
	case "top_list", "top_inst":
		maxRows = 10000
	}
	return maxRows
}
