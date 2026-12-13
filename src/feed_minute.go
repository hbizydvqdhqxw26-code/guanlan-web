package main

import (
	"cmp"
	"fmt"
	"maps"
	"slices"
	"strings"
	"sync"
	"time"
)

// One published minute per key. This holds aggregate observations, never
// minute-by-minute copies of the order book. Gaps are not interpolated.
var closed struct {
	sync.Mutex
	day, key string
	running  bool
	attempts int
	points   map[string]obj
	last     obj
	sw       []obj
	swError  string
	retry    time.Time
}

func readClosed(day, until string) (map[string]obj, obj) {
	closed.Lock()
	defer closed.Unlock()
	if closed.day != day {
		return nil, nil
	}
	out := map[string]obj{}
	for k, v := range closed.points {
		if k <= until {
			out[k] = v
		}
	}
	return out, closed.last
}
func refreshMinute(day, prev, until string) {
	keys := sessionKeys(1, until)
	if len(keys) == 0 {
		return
	}
	key := keys[len(keys)-1]
	closed.Lock()
	if day != closed.day || key != closed.key {
		closed.attempts = 0
	}
	if closed.running || day == closed.day && (time.Now().Before(closed.retry) || key == closed.key && (closed.attempts >= 2 || closed.points[key] != nil)) {
		closed.Unlock()
		return
	}
	if day != closed.day {
		closed.day = day
		closed.points = map[string]obj{}
		closed.sw = nil
		closed.last = nil
		closed.swError = ""
	}
	closed.running = true
	closed.attempts++
	closed.key = key
	closed.Unlock()
	go func() {
		st := time.Now()
		var point obj
		var err, swErr error
		var sw []obj
		parallel(func() { point, err = closedBreadth(day, key, direct) }, func() {
			sw, swErr = memo("sw"+day+key, time.Minute, func() ([]obj, error) { return swNow(day) })
		})
		meta := obj{"time": key, "ms": time.Since(st).Milliseconds(), "source": "rt_min"}
		closed.Lock()
		if err != nil {
			meta["error"] = err.Error()
			closed.retry = time.Now().Add(max(3*time.Second, time.Since(st)))
			if strings.Contains(err.Error(), "频") || strings.Contains(err.Error(), "429") {
				closed.retry = time.Now().Add(time.Minute)
			}
		} else {
			closed.points[key] = point
			meta["covered"] = point["received"]
			meta["valid"] = point["total"]
		}
		closed.swError = ""
		if swErr != nil {
			closed.swError = swErr.Error()
			meta["swError"] = closed.swError
		}
		closed.sw = sw
		closed.last = meta
		closed.running = false
		closed.Unlock()
		stream.mu.Lock()
		stream.notify()
		stream.mu.Unlock()
	}()
	// Use the already tested incremental history reader, shared with /pulse.
	// A provider may not publish today's stk_mins until after the close.
	go func() {
		slots := sessionKeys(observationStep, until)
		if len(slots) > 0 {
			_, _ = rebuild(day, prev, slots[len(slots)-1], observationStep, true)
		}
	}()
}
func closedBreadth(day, key string, read func(string, params, string) (table, error)) (obj, error) {
	u, err := identities(day)
	if err != nil {
		return nil, err
	}
	codes := slices.Sorted(maps.Keys(u.listed))
	codes = slices.DeleteFunc(codes, func(code string) bool { return u.suspended[code] })
	const fields = "ts_code,freq,time,close"
	chunks := slices.Collect(slices.Chunk(codes, 999))
	parts := make([]table, len(chunks))
	var lastErr error
	for start := 0; start < len(chunks); start += 2 {
		var jobs []func()
		errs := make([]error, 2)
		for pos := start; pos < min(len(chunks), start+2); pos++ {
			jobs = append(jobs, func() {
				data, e := read("rt_min", params{"ts_code": strings.Join(chunks[pos], ","), "freq": "1MIN"}, fields)
				if e != nil {
					errs[pos-start] = e
					return
				}
				if data.Has_more || strings.Join(data.Fields, ",") != fields || len(data.Items) >= 1000 {
					errs[pos-start] = fmt.Errorf("闭合分钟字段异常或截断")
					return
				}
				parts[pos] = data
			})
		}
		parallel(jobs...)
		for _, e := range errs {
			if e != nil {
				lastErr = e
			}
		}
	}
	prices := map[string]float64{}
	for pos, part := range parts {
		for _, row := range part.Items {
			if len(row) != 4 || row[1] != "1MIN" || row[2] != iso(day)+" "+key+":00" {
				continue
			}
			code := str(row[0])
			if _, ok := slices.BinarySearch(chunks[pos], code); !ok {
				continue
			}
			if _, dup := prices[code]; dup {
				prices[code] = 0
				continue
			}
			prices[code] = num(row[3])
		}
	}
	bands, _ := priceBands(day)
	rows := []quote{}
	up, down, known := 0, 0, 0
	for _, band := range bands.Items {
		price := prices[str(band[0])]
		if price <= 0 {
			continue
		}
		if ref := num(band[2]); ref > 0 {
			rows = append(rows, quote{Pct: round((price/ref-1)*100, 4)})
		}
		if num(band[4]) > 0 && price >= num(band[4]) && price <= num(band[3]) {
			known++
			if price == num(band[3]) {
				up++
			}
			if price == num(band[4]) {
				down++
			}
		}
	}
	received := 0
	for _, price := range prices {
		if price > 0 {
			received++
		}
	}
	if received == 0 {
		if lastErr != nil {
			return nil, lastErr
		}
		return nil, fmt.Errorf("无有效分钟末价")
	}
	result := obj{"time": key, "total": len(rows), "received": received, "expected": len(codes), "bandTotal": known, "source": "rt_min · 有末价及参考价，含 ST"}
	result["sampleOnly"] = received < len(codes) || len(rows) < received || u.directoryIncomplete || u.suspensionUnknown
	if len(rows) > 0 {
		m := summarize(rows)
		result["up"], result["down"], result["flat"], result["median"] = m["up"], m["down"], m["flat"], m["median"]
	}
	if known > 0 {
		result["atUp"], result["atDown"] = up, down
	}
	return result, nil
}
func swNow(day string) ([]obj, error) {
	const fields = "ts_code,name,trade_time,close,pre_close,amount"
	v, e := direct("rt_sw_k", params{}, fields)
	if e != nil {
		return nil, e
	}
	if v.Has_more || strings.Join(v.Fields, ",") != fields {
		return nil, fmt.Errorf("申万行情截断或字段异常")
	}
	out := []obj{}
	for _, r := range v.Items {
		if len(r) != 6 || len(str(r[2])) != 19 || str(r[2])[:10] != iso(day) || num(r[3]) <= 0 || num(r[4]) <= 0 {
			continue
		}
		out = append(out, obj{"code": r[0], "name": r[1], "time": str(r[2])[11:], "quote": obj{"changePct": round((num(r[3])/num(r[4])-1)*100, 3), "amount": r[5]}})
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("无当日申万指数")
	}
	slices.SortFunc(out, func(a, b obj) int { return strings.Compare(str(a["code"]), str(b["code"])) })
	return out, nil
}
func swAt(day, at string) ([]obj, error) {
	closed.Lock()
	defer closed.Unlock()
	if day != closed.day || closed.sw == nil {
		return nil, fmt.Errorf("当前无申万实时行情 %s", closed.swError)
	}
	var out []obj
	for _, r := range closed.sw {
		if str(r["time"]) <= at && clockSec(at)-clockSec(str(r["time"])) <= 120 {
			out = append(out, r)
		}
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("尚无该时点的申万实时行情")
	}
	slices.SortStableFunc(out, func(a, b obj) int {
		return cmp.Compare(num(b["quote"].(obj)["changePct"]), num(a["quote"].(obj)["changePct"]))
	})
	return out, nil
}
