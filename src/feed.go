package main

import (
	"cmp"
	"context"
	"crypto/sha256"
	"fmt"
	"maps"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"time"
)

const rtFields = "ts_code,name,trade_time,pre_close,open,high,low,close,vol,amount,num,bid_price1,bid_volume1,ask_price1,ask_volume1"
const idxFields = "ts_code,trade_time,pre_close,close,amount"
const idxCodes = "000001.SH,399001.SZ,399006.SZ,000688.SH,399106.SZ"

// The writer is the service clock. All readers, including the CLI, use immutable published frames.
type quoteFeed struct {
	mu      sync.RWMutex
	trial   int // Optional bounded comparison on an isolated acceptance run.
	frames  []*frame
	partial *frame // Symbol-only fallback for a severely incomplete response.
	window  []*sample
	tape    []obj
	state   obj
	changed chan struct{}
	delay   time.Duration
	version uint64
}

var stream = quoteFeed{changed: make(chan struct{}), state: obj{}}

type l1 struct {
	Time            string `json:"tradeTime,omitempty"`
	ObservedThrough string `json:"observedThrough,omitempty"`
	SourceTime      string `json:"sourceTime,omitempty"`
	RawTrades       any    `json:"rawTrades,omitempty"`
	Trades          any    `json:"trades"`
	Bid             any    `json:"bidPrice1"`
	BidSize         any    `json:"bidVolume1"`
	Ask             any    `json:"askPrice1"`
	AskSize         any    `json:"askVolume1"`
}
type tick struct {
	sec                   int
	pct, amount           float64
	up, limitKnown, noPct bool
}
type sample struct {
	clock  string
	median float64
	rows   map[string]tick
}

func takeSample(f *frame) *sample {
	s := &sample{f.end, num(f.stats["median"]), make(map[string]tick, len(f.rows))}
	for _, q := range f.rows {
		sec := -1
		if stamp := f.depth[q.Code].Time; len(stamp) == 19 && f.depth[q.Code].SourceTime == "" {
			sec = clockSec(stamp[11:])
		}
		if f.replay {
			sec = clockSec(f.end)
		}
		s.rows[q.Code] = tick{sec, q.Pct, q.Amount, q.Pool == "zt", f.banded[q.Code], q.NoPct}
	}
	return s
}
func (q *quoteFeed) read(stamp string) (*frame, error) {
	q.mu.RLock()
	defer q.mu.RUnlock()
	for _, f := range q.frames {
		if stamp == "" && q.state["date"] != nil && q.state["date"] != f.date {
			break
		}
		if stamp == "" || f.at == stamp {
			return f, nil
		}
	}
	if stamp != "" {
		return nil, fmt.Errorf("快照已过期，请刷新后再查看")
	}
	if err := str(q.state["error"]); err != "" {
		return nil, fmt.Errorf("市场行情尚不可用 · %s", err)
	}
	return nil, fmt.Errorf("尚无本时段实时快照，请查看交易日截面")
}
func latest() (*frame, error) { return stream.read("") }
func frameAt(stamp string) (*frame, error) {
	stream.mu.RLock()
	f := stream.partial
	match := f != nil && (stamp == f.at || stamp == "" && f.date == stream.state["date"])
	stream.mu.RUnlock()
	if match {
		return f, nil
	}
	return stream.read(stamp)
}
func (q *quoteFeed) status() (obj, <-chan struct{}) {
	q.mu.RLock()
	defer q.mu.RUnlock()
	return q.statusLocked(), q.changed
}
func (q *quoteFeed) statusLocked() obj {
	// Timing and sampler counters stay on /stats. Quote consumers need the
	// session, observed coverage and errors from the current attempt.
	s := obj{"version": q.version, "available": false}
	for k, v := range q.state {
		switch k {
		case "date", "phase", "stage", "preferLive", "sampleReceived", "attemptCoverage", "staleCodes", "error":
			s[k] = v
		default:
			if strings.HasSuffix(k, "Error") {
				s[k] = v
			}
		}
	}
	if f := q.partial; f != nil && f.date == s["date"] {
		s["sampleAt"] = f.at
		s["sampleCount"] = len(f.rows)
	}
	if len(q.frames) > 0 && (s["date"] == nil || s["date"] == q.frames[0].date) {
		f := q.frames[0]
		s["at"], s["day"], s["end"], s["start"] = f.at, f.date, f.end, f.start
		s["available"] = true
		s["valid"], s["directory"] = len(f.rows), f.total
		edge := f.end
		if edge == "" {
			edge = f.start
		}
		s["stale"] = s["error"] != nil || !sourceClock(f.date, iso(f.date)+" "+edge, str(s["phase"]), now())
		if f.stats["sampleOnly"] == true {
			s["sampleOnly"] = true
		}
		s["coverage"] = f.coverage
		if s["staleCodes"] == nil {
			s["staleCodes"] = f.lagging
		}
	}
	return s
}

func (q *quoteFeed) stats() obj {
	q.mu.RLock()
	defer q.mu.RUnlock()
	s := q.statusLocked()
	maps.Copy(s, q.state)
	s["serverMs"] = time.Now().UnixMilli()
	if s["sampleAt"] != nil {
		s["samplePublishedMs"] = q.partial.published
	}
	if s["available"] == true {
		f := q.frames[0]
		s["publishedMs"] = f.published
		if stamp, e := time.ParseInLocation(time.DateTime, iso(f.date)+" "+f.end, sh); e == nil {
			s["lastSourceAgeMs"] = now().Sub(stamp).Milliseconds()
		}
	}
	return s
}
func feedStatus() obj        { s, _ := stream.status(); return s }
func (q *quoteFeed) notify() { close(q.changed); q.changed = make(chan struct{}) }
func versions(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	c := http.NewResponseController(w)
	for {
		s, ch := stream.status()
		_ = c.SetWriteDeadline(time.Now().Add(15 * time.Second))
		if _, e := fmt.Fprintf(w, "data: %s\n\n", toJSON(s)); e != nil || c.Flush() != nil {
			return
		}
		_ = c.SetWriteDeadline(time.Time{})
		select {
		case <-r.Context().Done():
			return
		case <-ch:
		case <-time.After(20 * time.Second):
		}
	}
}
func clockSec(s string) int {
	if len(s) < 8 {
		return -1
	}
	return int(number(s[:2]))*3600 + int(number(s[3:5]))*60 + int(number(s[6:8]))
}
func (q *quoteFeed) keep(f *frame) {
	if len(q.frames) > 0 && q.frames[0].date != f.date {
		q.frames = nil
		q.window = nil
		q.tape = nil
	}
	s := takeSample(f)
	f.sample = s
	// Take one compact reference per minute. Never bridge lunch or a gap.
	for len(q.window) > 0 && clockSec(s.clock)-clockSec(q.window[0].clock) > 360 {
		q.window = q.window[1:]
	}
	for _, p := range q.window {
		age := clockSec(s.clock) - clockSec(p.clock)
		if age >= 300 && age <= 360 {
			f.base = p
		}
	}
	if len(q.window) == 0 || q.window[len(q.window)-1].clock[:5] != s.clock[:5] {
		q.window = append(q.window, s)
	}
	// Latest observed cross-section per minute, not the minute close.
	point := obj{"time": s.clock, "source": "rt_k", "valid": len(f.rows), "total": f.stats["total"], "expected": f.coverage.Expected,
		"sampleOnly": f.stats["sampleOnly"] == true || f.coverage.Comparable < f.coverage.Valid,
		"up":         f.stats["up"], "flat": f.stats["flat"], "down": f.stats["down"], "median": f.stats["median"], "amount": f.stats["amount"],
		"bandTotal": f.limitCoverage, "atUp": f.sent["ztCount"], "atDown": f.sent["dtCount"], "offHigh": f.sent["zbCount"],
		"atLimitPct": f.sent["atLimitPct"], "height": f.sent["height"], "promotion": f.sent["promotion"], "stIncomplete": f.sent["stIncomplete"]}
	if n := len(q.tape); n > 0 && str(q.tape[n-1]["time"])[:5] == s.clock[:5] {
		q.tape[n-1] = point
	} else {
		q.tape = append(q.tape, point)
	}
	if len(q.tape) > 242 {
		q.tape = q.tape[1:]
	}
	// Freeze the slice at publication, including the last point. A request
	// pinned to this version must never see a future revision of that point.
	f.observed = slices.Clone(q.tape)
	f.published = time.Now().UnixMilli()
	q.frames = append([]*frame{f}, q.frames[:min(5, len(q.frames))]...)
	q.version++
}

// Do not replace a market observation with a minority of valid prices.
// A missing trading reference affects returns alone, never the price sample.
func (f *frame) individualOnly() bool {
	v := f.coverage
	return f.stats["sampleOnly"] == true && (v.Truncated || v.Valid <= v.Expected-v.Valid)
}

func (q *quoteFeed) finish(f *frame, err error, meta obj, elapsed time.Duration) time.Duration {
	waiting := time.Now()
	q.mu.Lock()
	defer q.mu.Unlock()
	meta["publishWaitUs"] = time.Since(waiting).Microseconds()
	if f != nil {
		var old *frame
		if len(q.frames) > 0 {
			old = q.frames[0]
		}
		if f.individualOnly() && q.partial != nil {
			old = q.partial
		}
		if old != nil && (old.date > f.date || old.date == f.date && old.end > f.end) {
			err = fmt.Errorf("行情交易日或时点回退 %s %s", f.date, f.end)
			f = nil
		}
	}
	if f != nil && f.individualOnly() && len(f.rows) > 0 {
		meta["sampleReceived"] = true
		if err == nil {
			err = fmt.Errorf("市场样本不足，行情 %d/%d", f.coverage.Valid, f.coverage.Expected)
		}
		if q.partial == nil || q.partial.date != f.date || q.partial.digest != f.digest {
			f.published = time.Now().UnixMilli()
			f.sample = takeSample(f)
			q.partial = f
		} else {
			meta["duplicate"] = true
		}
	} else if err == nil {
		q.partial = nil
		if len(q.frames) > 0 && q.frames[0].date == f.date && q.frames[0].digest == f.digest {
			meta["duplicate"] = true
		}
	}
	// One outstanding fetch. Start-to-start interval adapts to measured network
	// time. Repeated payloads and provider throttling back off independently.
	floor := max(2*time.Second, elapsed+elapsed/3)
	switch {
	case err != nil:
		meta["error"] = err.Error()
		q.delay = min(time.Minute, max(floor*2, q.delay*2))
		if strings.Contains(err.Error(), "频") || strings.Contains(err.Error(), "429") {
			q.delay = time.Minute
		}
	case meta["duplicate"] == true:
		q.delay = min(30*time.Second, max(floor, q.delay+q.delay/2))
	default:
		q.keep(f)
		q.delay = floor
	}
	meta["pace"] = "adaptive"
	// Optional comparison only slows the same producer down. Never add a second poller.
	if meta["duplicate"] != true && q.trial > 0 && meta["phase"] == "盘中" && err == nil {
		if q.trial <= 12 {
			q.delay = min(time.Minute, 2*q.delay)
			meta["pace"] = "conservative"
		}
		q.trial--
	}
	meta["periodMs"] = q.delay.Milliseconds()
	meta["totalMs"] = elapsed.Milliseconds()
	q.state = meta
	q.notify()
	if err != nil {
		return q.delay
	}
	return max(300*time.Millisecond, q.delay-elapsed)
}
func fetchBatch(codes []string, read func(string, params, string) (table, error), suspended ...string) (table, error) {
	var joined table
	var missing error
	for batch := range slices.Chunk(codes, 5800) {
		v, e := read("rt_k", params{"ts_code": strings.Join(batch, ",")}, rtFields)
		if e != nil {
			missing = e
			continue
		}
		if strings.Join(v.Fields, ",") != rtFields || v.Has_more || len(v.Items) >= 6000 {
			joined.Has_more = joined.Has_more || v.Has_more || len(v.Items) >= 6000
			missing = fmt.Errorf("rt_k 返回 %d/%d 或字段、分页异常", len(v.Items), len(batch))
			continue
		}
		want := map[string]bool{}
		for _, c := range batch {
			if want[c] {
				return table{}, fmt.Errorf("rt_k 重复请求代码 %s", c)
			}
			want[c] = true
		}
		for _, r := range v.Items {
			if len(r) != len(v.Fields) || !want[str(r[0])] {
				missing = fmt.Errorf("rt_k 代码重复、越批或残行")
				if len(r) == len(v.Fields) && slices.Contains(batch, str(r[0])) {
					joined.Items = append(joined.Items, r) // inspect excludes both duplicate rows
				}
				continue
			}
			joined.Items = append(joined.Items, r)
			delete(want, str(r[0]))
		}
		for c := range want {
			if !slices.Contains(suspended, c) {
				missing = fmt.Errorf("rt_k 批次缺少应有代码 %s，返回 %d/%d", c, len(v.Items), len(batch))
				break
			}
		}
	}
	slices.SortFunc(joined.Items, func(a, b []any) int { return cmp.Compare(str(a[0]), str(b[0])) })
	return joined, missing
}

// rt_k supplies raw prices and cumulative volume in shares at the same instant.
// readEquity has already converted the dated floating capital to shares.
func (f *frame) applyLiveFacts(d directory) {
	for i := range f.rows {
		q := &f.rows[i]
		s := d.Names[q.Code]
		q.Industry, q.Spell = s.Industry, s.Spell
		q.sourceTime = f.depth[q.Code].SourceTime
		q.applyFloating(f.shares[q.Code].floating)
	}
}

func (q *quote) applyFloating(floating float64) {
	if floating <= 0 {
		return
	}
	if q.Cap == nil && q.Close > 0 {
		mv := q.Close * floating
		q.Cap = &mv
	}
	if q.Turn == nil && q.Shares > 0 {
		turn := q.Shares / floating * 100
		q.Turn = &turn
	}
}

func loadQuotes(day, prev, phase string, meta obj) (*frame, error) {
	d, err := catalog()
	if err != nil {
		return nil, err
	}
	u, err := identities(day)
	if err != nil {
		return nil, err
	}
	codes := slices.Sorted(maps.Keys(u.listed))
	var capital equityData
	var stList map[string]bool
	var capitalErr, stErr error
	var t, idx, bounds table
	var idxErr, bandErr, errorPrior error
	var prior map[string][]poolRow
	var stockMs, indexMs int64
	parallel(func() {
		st := time.Now()
		t, err = fetchBatch(codes, direct, slices.Collect(maps.Keys(u.suspended))...)
		stockMs = time.Since(st).Milliseconds()
	},
		func() {
			st := time.Now()
			idx, idxErr = direct("rt_idx_k", params{"ts_code": idxCodes}, idxFields)
			indexMs = time.Since(st).Milliseconds()
		},
		func() { capital, capitalErr = premarket(day) }, func() { stList, stErr = stockST(day) }, func() { bounds, bandErr = priceBands(day) }, func() { prior, errorPrior = limitList(prev) })
	meta["stockMs"], meta["indexMs"] = stockMs, indexMs
	if err != nil && len(t.Items) == 0 {
		return nil, err
	}
	st := now()
	// Do not let a fetch straddling 11:30 use the previous phase.
	if phase == "盘中" && sessionPhase(st, day, true) == "午休" {
		phase = "午休"
		meta["phase"], meta["stage"] = phase, tradingStage(st, true)
	}
	priorFrame, _ := latest()
	usable := table{Fields: t.Fields}
	u = u.withBands(bounds)
	cv := u.inspect(t, phase, st, priorFrame, &usable)
	if err != nil {
		meta["stockError"] = err.Error()
	}
	meta["attemptCoverage"] = cv
	meta["staleCodes"] = cv.BadTime
	t = usable
	f, e := parseFrame(u, t, st.Format("2006-01-02 15:04:05.000"))
	if e != nil {
		if cv.err() != nil {
			return nil, cv.err()
		}
		return nil, e
	}
	f.coverage = cv
	f.total = cv.Listed
	f.lagging = cv.BadTime
	f.suspended = u.suspended
	f.shares = capital.rows
	f.st = stList
	f.stPartial = stErr != nil
	if stErr != nil {
		meta["stError"] = stErr.Error()
	}
	if capitalErr != nil {
		meta["capitalError"] = capitalErr.Error()
	}
	f.depth = make(map[string]l1, len(t.Items))
	for _, r := range t.Items {
		book := slices.Clone(r[10:])
		for i, x := range book {
			if !numberPresent(x) || num(x) < 0 {
				book[i] = nil
			}
		}
		// The BSE supplied num=0 even for positive volume and value.
		var rawTrades any
		if book[0] == 0.0 && num(r[8]) > 0 && num(r[9]) > 0 {
			rawTrades, book[0] = book[0], nil
		}
		f.depth[str(r[0])] = l1{Time: str(r[2]), SourceTime: cv.sourceTimes[str(r[0])], RawTrades: rawTrades, Trades: book[0], Bid: book[1], BidSize: book[2], Ask: book[3], AskSize: book[4]}
	}
	f.applyLiveFacts(d)
	if idxErr == nil {
		idx, idxErr = checkIndex(idx, day, phase, st)
	} else {
		idx = table{}
	}
	if idxErr != nil {
		meta["indexError"] = idxErr.Error()
	}
	f.turnover = indexAmount(idx, day)
	for _, ind := range indices[:4] {
		for _, row := range idx.Items {
			if row[0] == ind[0] && num(row[3]) > 0 {
				item := obj{"name": ind[1], "code": ind[0], "time": str(row[1])[11:], "close": row[3]}
				if num(row[2]) > 0 {
					item["prev"], item["pct"] = row[2], pct(num(row[3]), num(row[2]))
				}
				f.index = append(f.index, item)
			}
		}
	}
	if bandErr != nil {
		meta["limitError"] = bandErr.Error()
		bounds = table{}
	}
	if errorPrior != nil {
		meta["priorError"] = errorPrior.Error()
	}
	f.enrich(prior["zt"], bounds)
	if errorPrior != nil && prior != nil {
		f.sent["sampleOnly"], f.sent["priorError"] = true, errorPrior.Error()
	}
	// A corrected trading reference can change dependent statistics even
	// when the raw tick has not changed.
	f.digest = sha256.Sum256(toJSON([]any{t.Items, idx.Items, bounds.Items, f.limitCoverage, prior["zt"], meta["priorError"], capital.digest, stList, f.stPartial, cv, cv.untradedRefs}))
	builds.Add(1)
	meta["computeMs"] = time.Since(st).Milliseconds()
	if tm, err := time.ParseInLocation(time.DateTime, iso(day)+" "+f.end, sh); err == nil {
		meta["sourceAgeMs"] = st.Sub(tm).Milliseconds()
		meta["spanSeconds"] = clockSec(f.end) - clockSec(f.start)
	}
	return f, nil
}
func checkIndex(t table, day, phase string, at time.Time) (table, error) {
	if strings.Join(t.Fields, ",") != idxFields || t.Has_more {
		return table{}, fmt.Errorf("指数字段异常或截断")
	}
	codes := strings.Split(idxCodes, ",")
	rows := map[string][]any{}
	for _, row := range t.Items {
		if len(row) != 5 {
			continue
		}
		if phase == "午休" {
			if effective, ok := rowStamp(day, str(row[1]), phase, at); ok && effective != str(row[1]) {
				row = slices.Clone(row)
				row[1] = effective
			}
		}
		if !sourceClock(day, str(row[1]), phase, at) {
			continue
		}
		code := str(row[0])
		if _, exists := rows[code]; exists {
			rows[code] = nil
		} else {
			rows[code] = row
		}
	}
	out := table{Fields: t.Fields}
	for _, code := range codes {
		if row := rows[code]; row != nil {
			out.Items = append(out.Items, row)
		}
	}
	if len(out.Items) != len(codes) {
		return out, fmt.Errorf("指数覆盖 %d/%d", len(out.Items), len(codes))
	}
	return out, nil
}
func direct(name string, p params, fields string) (table, error) {
	datasetReads.add(name)
	return request(name, p, fields)
}
func due(phase, day, end string, at time.Time) bool {
	if day != at.In(sh).Format("20060102") {
		return false
	}
	switch phase {
	case "盘中":
		return true
	case "午休":
		// A single missing or inactive name must not keep the lunch poller running.
		return end < "11:30:00" && at.In(sh).Format("15:04") == "11:30"
	case "已收盘":
		return end < "15:00:00"
	}
	return false
}
func (q *quoteFeed) step() time.Duration {
	start := now()
	days, e := calendar()
	info := obj{"started": start.Format(time.DateTime)}
	if e != nil {
		return q.finish(nil, e, info, time.Since(start))
	}
	s := session(days)
	phase := str(s["phase"])
	day := days[0]
	info["phase"], info["stage"], info["date"], info["preferLive"] = phase, s["stage"], day, s["preferLive"]
	old, _ := q.read("")
	end := ""
	if old != nil && old.date == day {
		end = old.end
	}
	// Acquire the session-end observation even if the closing file is late.
	// A partial daily response cannot stand in for the missing end frame.
	need := due(phase, day, end, start)
	if phase == "午休" && end == "" && !need {
		// A cold start during lunch still needs a first snapshot, once.
		q.mu.RLock()
		need = q.state["phase"] != "午休" || q.state["date"] != day
		q.mu.RUnlock()
	}
	if need && phase == "已收盘" {
		_, cv, err := observedDaily(day)
		need = err != nil || cv.err() != nil
	}
	if need {
		f, e := loadQuotes(day, previousDay(days, day), phase, info)
		if e == nil && phase == "已收盘" && due(phase, day, f.end, start) {
			e = fmt.Errorf("等待时段末快照，数据仅到 %s", f.end)
		}
		return q.finish(f, e, info, time.Since(start))
	}
	q.mu.Lock()
	if q.state["stage"] != s["stage"] || q.state["phase"] != phase || q.state["preferLive"] != s["preferLive"] || q.state["date"] != day {
		if phase == "午休" && q.state["error"] != nil {
			info["error"] = q.state["error"]
		}
		q.state = info
		q.notify()
	}
	q.mu.Unlock()
	return time.Until(start.Truncate(time.Minute).Add(time.Minute)) + 100*time.Millisecond
}
func (q *quoteFeed) run(ctx context.Context) {
	if os.Getenv("GUANLAN_COMPARE_PACE") == "1" {
		q.trial = 24
	}

	for ctx.Err() == nil {
		delay := q.step()
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
	}
}
func feedReport(code string) obj {
	stream.mu.RLock()
	s := stream.statusLocked()
	var f *frame
	if len(stream.frames) > 0 && s["day"] != nil {
		f = stream.frames[0]
	}
	if stream.partial != nil && s["sampleAt"] != nil && code != "" {
		f = stream.partial
		s["marketAt"] = s["at"]
		s["at"], s["start"], s["end"], s["day"], s["coverage"], s["sampleOnly"] = f.at, f.start, f.end, f.date, f.coverage, true
	}
	if f != nil {
		if !f.individualOnly() {
			s["observed"] = f.observed
		}
		if f.base != nil {
			s["compareFrom"] = f.base.clock
		}
		if code != "" {
			if top, ok := f.depth[code]; ok {
				if top.SourceTime != "" {
					top.ObservedThrough, top.Time = top.Time, ""
				}
				s["code"], s["level1"] = code, top
				f.changes(code, s)
				if bar := f.dayBar(code); bar != nil {
					s["dayBar"] = bar
				} else if f.suspended[code] {
					s["priceState"] = "suspended"
				}
			} else {
				if f.suspended[code] {
					s["code"], s["priceState"] = code, "suspended"
				} else {
					s["missing"] = code
				}
			}
		}
	}
	stream.mu.RUnlock()
	return s
}

// dayBar is a view of this immutable rt_k publication. No extra query, no
// adjustment, no intraday backfill from daily or daily_basic.
func (f *frame) dayBar(code string) obj {
	if f.replay || f.depth[code].Time == "" {
		return nil
	}
	for _, q := range f.rows {
		if q.Code != code {
			continue
		}
		bar := obj{"tsCode": code, "date": f.date, "asof": f.at, "tradeTime": f.depth[code].Time, "source": "rt_k", "period": "dayToDate", "final": false, "adjustment": "none", "open": q.Open, "high": q.High, "low": q.Low, "close": q.Close, "preClose": q.Prev, "priceUnit": "CNY", "volumeShares": q.Shares, "amountYuan": q.Amount}
		if raw := f.depth[code].SourceTime; raw != "" {
			bar["sourceTime"] = raw
			bar["observedThrough"] = bar["tradeTime"]
			delete(bar, "tradeTime")
		}
		q.describeReference(bar)
		if q.Vol <= 0 {
			delete(bar, "volumeShares")
		}
		if q.Amount <= 0 {
			delete(bar, "amountYuan")
		}
		if x, ok := f.shares[code]; ok {
			if x.total > 0 {
				bar["totalShares"] = x.total
			}
			if x.floating > 0 {
				bar["floatShares"] = x.floating
			}
			if x.total > 0 || x.floating > 0 {
				bar["shareSource"] = "stk_premarket"
			}
		}
		if b, ok := f.limits[code]; ok {
			bar["upLimit"], bar["downLimit"], bar["limitSource"] = b[0], b[1], "stk_limit"
		}
		return bar
	}
	return nil
}
