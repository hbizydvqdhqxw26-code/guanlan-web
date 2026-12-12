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
func refreshMinute(f *frame, prev, until string) {
	day := f.date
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
		parallel(func() { point, err = closedBreadth(day, key, f, direct) }, func() {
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
func closedBreadth(day, key string, f *frame, read func(string, params, string) (table, error)) (obj, error) {
	codes := slices.Sorted(maps.Keys(f.depth))
	received := len(codes)
	for c := range f.suspended {
		if _, ok := f.depth[c]; !ok {
			received++
		}
	}
	if len(codes) == 0 || received != f.total {
		return nil, fmt.Errorf("当日身份覆盖 %d/%d", len(codes), f.total)
	}
	const fields = "ts_code,freq,time,close"
	// Respect documented 1000-row limit. Some responses set has_more exactly
	// at 1000, even if all requested identities were returned.
	chunks := slices.Collect(slices.Chunk(codes, 999))
	parts := make([]table, len(chunks))
	errs := make([]error, len(chunks))
	for i := 0; i < len(chunks); i += 2 {
		var jobs []func()
		for n := i; n < min(i+2, len(chunks)); n++ {
			jobs = append(jobs, func() {
				cs := chunks[n]
				parts[n], errs[n] = read("rt_min", params{"ts_code": strings.Join(cs, ","), "freq": "1MIN"}, fields)
				v := parts[n]
				if errs[n] != nil {
					return
				}
				if v.Has_more || strings.Join(v.Fields, ",") != fields || len(v.Items) != len(cs) {
					errs[n] = fmt.Errorf("闭合分钟批 %d 覆盖 %d/%d", n+1, len(v.Items), len(cs))
					return
				}
				expected := map[string]bool{}
				for _, c := range cs {
					expected[c] = true
				}
				for _, r := range v.Items {
					if len(r) != 4 || !expected[str(r[0])] || r[1] != "1MIN" || r[2] != iso(day)+" "+key+":00" {
						errs[n] = fmt.Errorf("第 %d 批时点或代码不一致，目标 %s", n+1, key)
						return
					}
					delete(expected, str(r[0]))
				}
			})
		}
		parallel(jobs...)
		for _, e := range errs[i:min(i+2, len(chunks))] {
			if e != nil {
				return nil, e
			}
		}
	}
	// Closed-minute prices only, paired with reference prices from stk_limit.
	// Never use later rt_k volume to determine an earlier sample.
	bands, e := priceBands(day)
	if e != nil {
		return nil, e
	}
	refs := map[string][]any{}
	for _, r := range bands.Items {
		if r[1] == day {
			refs[str(r[0])] = r
		}
	}
	rows := []quote{}
	up, dn, known := 0, 0, 0
	for _, v := range parts {
		for _, r := range v.Items {
			if f.suspended[str(r[0])] {
				continue
			}
			b := refs[str(r[0])]
			price := num(r[3])
			if !numberPresent(r[3]) || price <= 0 || len(b) != 5 || num(b[2]) <= 0 {
				return nil, fmt.Errorf("分钟末价或前收缺失 %s", r[0])
			}

			rows = append(rows, quote{Pct: round((price/num(b[2])-1)*100, 4)})
			if num(b[3]) > num(b[2]) && num(b[4]) < num(b[2]) && num(b[4]) > 0 && price <= num(b[3]) && price >= num(b[4]) {
				known++
				if price == num(b[3]) {
					up++
				}
				if price == num(b[4]) {
					dn++
				}
			}
		}
	}
	if len(rows) == 0 {
		return nil, fmt.Errorf("无有效分钟末价")
	}
	m := summarize(rows)
	x := obj{"time": key, "up": m["up"], "down": m["down"], "flat": m["flat"], "median": m["median"], "total": len(rows), "received": len(codes), "bandTotal": known, "source": "rt_min · 有末价及参考价，含 ST"}
	if known > 0 {
		x["atUp"], x["atDown"] = up, dn
	}
	return x, nil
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
