package main

import (
	"context"
	"log"
	"maps"
	"slices"
	"strings"
	"time"
)

// The same ts requests serve readers and settlement. Only the maintenance
// producer replaces a published table. Realtime frames never write here.

type closeRequest struct {
	name   string
	p      params
	fields string
}

func (r closeRequest) key() string { return r.name + string(toJSON(r.p)) + r.fields }

type closeBook struct {
	day, root string
	published map[string]table
	// Only individually viewed minute series, never the listing universe.
	minutes map[minuteKey]bool
	last    time.Time
}

var settlement closeBook // protected by the existing memo mutex

func closingRequest(name string, p params, fields string) bool {
	switch name {
	case "daily", "daily_basic", "moneyflow_dc", "limit_list_d":
		return p["trade_date"] == today()
	case "index_daily":
		return fields == indexRequest(p["ts_code"], today()).fields && p["end_date"] == today()
	}
	return false
}

func settledTable(name string, p params, fields string) (table, bool) {
	switch name {
	case "daily", "limit_list_d", "daily_basic", "index_daily", "moneyflow_dc":
	default:
		return table{}, false
	}
	mu.Lock()
	defer mu.Unlock()
	if settlement.root != dir {
		return table{}, false
	}
	t, ok := settlement.published[closeRequest{name, p, fields}.key()]
	return t, ok
}

func (b *closeBook) start(day string) {
	if b.day != day || b.root != dir {
		*b = closeBook{day: day, root: dir, published: map[string]table{}, minutes: map[minuteKey]bool{}}
	}
}

// A series that has a consumer is eligible for the closing sweep.
// No full-universe minute requests and no registration for past sessions.
func watchMinutes(k minuteKey) {
	mu.Lock()
	defer mu.Unlock()
	settlement.start(k.day)
	settlement.minutes[k] = true
}

func (q *quoteFeed) runMaintenance(ctx context.Context) {
	for ctx.Err() == nil {
		q.maintain()
		repairMinutes()
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Minute):
		}
	}
}

// Keep checking after the first complete daily response. Cold starts
// (including the next pre-open) reconcile the last closed session once.
func (q *quoteFeed) maintain() {
	days, err := calendar()
	if err != nil || len(days) == 0 {
		return
	}
	day, at := days[0], now()
	if day == today() && at.Format("15:04") < "15:00" {
		return
	}
	interval := time.Minute
	if at.Format("15:04") >= "15:30" {
		interval = 5 * time.Minute
	}
	if at.Format("15:04") >= "17:00" {
		interval = 30 * time.Minute
	}
	mu.Lock()
	settlement.start(day)
	if settlement.last.Format("20060102") == at.Format("20060102") && (day != today() || at.Format("15:04") >= "21:00" || at.Sub(settlement.last) < interval) {
		mu.Unlock()
		return
	}
	settlement.last = at
	wanted := slices.Collect(maps.Keys(settlement.minutes))
	mu.Unlock()
	trade := params{"trade_date": day}
	tasks := []closeRequest{{"daily", trade, dailyFields}, {"daily_basic", trade, basicFields}, {"limit_list_d", trade, poolFields}, {"moneyflow_dc", trade, fundFields}}
	for _, ix := range indices {
		tasks = append(tasks, indexRequest(ix[0], day))
	}
	tasks = append(tasks, indexRequest("399106.SZ", day))
	slots := make(chan struct{}, 4)
	var jobs []func()
	for _, key := range wanted {
		jobs = append(jobs, func() {
			slots <- struct{}{}
			defer func() { <-slots }()
			readMinuteAssets([]minuteKey{key}, minuteRead{current: true, force: true, from: "09:00", through: "15:00"})
		})
	}
	for _, r := range tasks {
		jobs = append(jobs, func() { slots <- struct{}{}; defer func() { <-slots }(); q.repair(day, r) })
	}
	parallel(jobs...)
}

func (q *quoteFeed) repair(day string, r closeRequest) {
	key := r.key()
	path := cachePath("ts2" + key)
	old, ok := settledTable(r.name, r.p, r.fields)
	if !ok {
		if saved, found := readCached[table](path, 0); found && strings.Join(saved.Fields, ",") == r.fields && len(saved.Items) > 0 {
			old = r.merge(day, table{}, saved)
			if len(old.Items) > 0 {
				q.commitClose(day, r, old)
			}
		}
	}
	datasetReads.add(r.name)
	raw, e := requestPages(r.name, r.p, r.fields)
	if e != nil || len(raw.Items) == 0 || strings.Join(raw.Fields, ",") != r.fields {
		return
	}

	if raw.Has_more && r.name != "limit_list_d" && r.name != "daily" && r.name != "moneyflow_dc" && r.name != "index_daily" {
		return
	}
	next := r.merge(day, old, raw)
	if len(next.Items) == 0 || old.Has_more == next.Has_more && slices.EqualFunc(old.Items, next.Items, slices.Equal[[]any]) {
		return
	}
	if r.name == "daily" {
		next.Received = now().Format(time.DateTime)
	}
	if err := save(path, toJSON(next)); err != nil {
		log.Print("盘后缓存写入失败 ", err)
	}
	q.commitClose(day, r, next)
}

// Reject wrong identities and duplicate keys. Partial daily
// deliveries upsert their own keys. Only a complete pool can revoke members.
func (r closeRequest) merge(day string, old, raw table) table {
	rows := map[string][]any{}
	key := func(x []any) string {
		if len(x) != len(raw.Fields) {
			return ""
		}
		for _, v := range x {
			switch v.(type) {
			case nil, float64, string, bool:
			default:
				return ""
			}
		}
		switch r.name {
		case "limit_list_d", "moneyflow_dc":
			if x[0] != day || !aShare(str(x[1])) {
				return ""
			}
			if r.name == "limit_list_d" && !slices.Contains([]string{"U", "Z", "D"}, str(x[10])) {
				return ""
			}
			if r.name == "moneyflow_dc" && !numberPresent(x[4]) {
				return ""
			}
			return str(x[1])
		case "index_daily":
			d := str(x[1])
			if x[0] != r.p["ts_code"] || len(d) != 8 || d > day || num(x[2]) <= 0 && (len(x) != 5 || num(x[4]) <= 0) {
				return ""
			}
			return d
		default:
			if x[1] != day || !aShare(str(x[0])) {
				return ""
			}
			if r.name == "daily" {
				if _, valid := cleanTrade(x, 2, false); !valid {
					return ""
				}
			}
			return str(x[0])
		}
	}
	for _, x := range old.Items {
		if k := key(x); k != "" {
			rows[k] = x
		}
	}
	counts := map[string]int{}
	for _, x := range raw.Items {
		counts[key(x)]++
	}
	if r.name == "limit_list_d" && !raw.Has_more && len(counts) == len(raw.Items) && counts[""] == 0 {
		clear(rows)
	}
	valid := 0
	for _, x := range raw.Items {
		k := key(x)
		if k == "" || counts[k] != 1 {
			continue
		}
		valid++
		if r.name == "daily" {
			x, _ = cleanTrade(x, 2, false)
		}
		if r.name == "index_daily" {
			x = slices.Clone(x)
			if num(x[2]) <= 0 {
				x[2], x[3] = nil, nil
			}
			if len(x) > 4 && num(x[4]) <= 0 {
				x[4] = nil
			}
		}
		if prev := rows[k]; prev != nil && r.name != "limit_list_d" {
			x = slices.Clone(x)
			for i, v := range x {
				if v != nil {
					continue
				}
				// A new price cannot inherit a return derived from an older price.
				if r.name == "daily_basic" && (i == 4 || i == 5) || r.name == "index_daily" && i == 3 && prev[2] != x[2] || r.name == "daily" && i == 7 {
					continue
				}
				x[i] = prev[i]
			}
		}
		rows[k] = x
	}
	if valid == 0 || r.name == "index_daily" && counts[day] != 1 {
		return old
	}
	out := table{Fields: raw.Fields, Received: raw.Received, Has_more: raw.Has_more || r.name == "limit_list_d" && valid != len(raw.Items)}
	for _, k := range slices.Sorted(maps.Keys(rows)) {
		out.Items = append(out.Items, rows[k])
	}
	return out
}

func (q *quoteFeed) commitClose(day string, r closeRequest, t table) {
	mu.Lock()
	if settlement.day != day || settlement.root != dir {
		mu.Unlock()
		return
	}
	settlement.published[r.key()] = t
	// Removing even an in-flight entry detaches that older computation.
	// Existing readers finish with their version, later readers cannot join it.
	var dependencies []string
	switch r.name {
	case "daily":
		dependencies = []string{"raw", "day", "pools", "summary", "desk|", "flow", "chart-series:", "cycle", "snapshot", "scan:"}
	case "daily_basic":
		dependencies = []string{"dailyBasic:", "day", "desk|", "chart-series:", "scan:"}
	case "limit_list_d":
		dependencies = []string{"limits", "pools", "summary", "day", "desk|", "cycle", "snapshot"}
	case "moneyflow_dc":
		dependencies = []string{"fundRows", "funds", "flow", "desk|"}
	case "index_daily":
		dependencies = []string{"idx" + r.p["ts_code"], "cycle", "snapshot"}
	}
	invalidateDay(day, dependencies)
	mu.Unlock()
	q.mu.Lock()
	if q.boardRevisions == nil {
		q.boardRevisions = map[string]uint64{}
	}
	q.boardRevisions[r.name]++
	q.revision++
	q.notify()
	q.mu.Unlock()
}

func (q *quoteFeed) minutesChanged(keys []minuteKey) {
	days, codes := map[string]bool{}, map[string]bool{}
	for _, k := range keys {
		days[k.day] = true
		codes[k.code] = true
	}
	mu.Lock()
	for day := range days {
		invalidateDay(day, []string{"desk|", "cycle", "intraday-v", "scan:", "replay", "snapshot"})
	}
	for key := range mem {
		if chart, ok := strings.CutPrefix(key, "chart-series:"); ok {
			code, _, _ := strings.Cut(chart, "|")
			if codes[code] {
				delete(mem, key)
			}
		}
	}
	mu.Unlock()
	q.mu.Lock()
	q.minuteRevision++
	q.revision++
	q.notify()
	q.mu.Unlock()
}

func invalidateDay(day string, dependencies []string) {
	for k := range mem {
		if !strings.Contains(k, day) && !strings.Contains(k, iso(day)) {
			continue
		}
		for _, prefix := range dependencies {
			if strings.HasPrefix(k, prefix) {
				delete(mem, k)
				break
			}
		}
	}
}
