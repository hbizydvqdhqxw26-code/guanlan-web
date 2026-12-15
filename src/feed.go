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
	boardRevisions map[string]uint64
	minuteRevision uint64
	revision       uint64 // Different from the rt_k sampling clock.
	lastSync       time.Time

	mu      sync.RWMutex
	trial   int // Optional bounded comparison on an isolated acceptance run.
	frames  []*frame
	inputs  liveInputs // producer-owned, immutable between deliveries
	window  []*sample
	tape    []obj
	archive *tapeLog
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

func (b l1) label() string {
	if b.SourceTime != "" {
		return b.SourceTime
	}
	return b.Time
}

type tick struct {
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
		if q.retained || q.Close <= 0 {
			continue
		}
		s.rows[q.Code] = tick{q.Pct, q.Amount, q.Pool == "zt", f.banded[q.Code], q.NoPct}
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
		return nil, fmt.Errorf("快照已过期，请查 archive 中显式保存的研究截面，或用 until 做历史重建")
	}
	if err := str(q.state["error"]); err != "" {
		return nil, fmt.Errorf("市场行情尚不可用 · %s", err)
	}
	return nil, fmt.Errorf("尚无本时段实时快照，请查看交易日截面")
}
func latest() (*frame, error) { return stream.read("") }
func (q *quoteFeed) status() (obj, <-chan struct{}) {
	q.mu.RLock()
	defer q.mu.RUnlock()
	return q.statusLocked(), q.changed
}
func (q *quoteFeed) statusLocked() obj {
	// Timing and sampler counters stay on /stats. Quote consumers need the
	// session, observed coverage and errors from the current attempt.
	s := obj{"version": q.version, "available": false, "revision": q.revision, "minuteRevision": q.minuteRevision}
	if q.archive != nil && q.archive.err != nil {
		s["archiveError"] = q.archive.err.Error()
	}
	for k, v := range q.state {
		switch k {
		case "date", "phase", "stage", "sync", "preferLive", "attemptCoverage", "staleCodes", "error":
			s[k] = v
		default:
			if strings.HasSuffix(k, "Error") {
				s[k] = v
			}
		}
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
		s["stale"] = s["error"] != nil || s["stockError"] != nil && s["attemptCoverage"] == nil || !sourceClock(f.date, iso(f.date)+" "+edge, str(s["phase"]), now())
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
func sameSession(a, b string) bool {
	return (a < "13:00") == (b < "13:00")
}

func (q *quoteFeed) keep(f *frame) {
	if len(q.frames) > 0 && q.frames[0].date != f.date {
		q.frames = nil
		q.window = nil
		q.tape = nil
	}
	if q.archive != nil && q.archive.day != f.date {
		q.tape = q.archive.restore(f.date)
	}
	if len(q.frames) > 0 {
		prev := q.frames[0]
		if f.stockDigest != ([32]byte{}) && prev.stockDigest == f.stockDigest && prev.factDigest == f.factDigest {
			f.sample, f.base, f.observed = prev.sample, prev.base, prev.observed
			q.pin(f)
			return
		}
	}
	s := takeSample(f)
	f.sample = s
	// Metadata and index arrivals can revise the view but never add
	// stock observations. Keep every already published version immutable.
	revise := len(q.frames) > 0 && f.stockDigest != ([32]byte{}) && q.frames[0].stockDigest == f.stockDigest
	if len(f.rows) == 0 {
		f.observed = q.tape[:len(q.tape):len(q.tape)]
		q.pin(f)
		return
	}
	sampledAt := f.at
	sampleID := fmt.Sprintf("%x", f.stockDigest[:16])
	if len(q.tape) > 0 && q.archive != nil {
		last := q.tape[len(q.tape)-1]
		if last["version"] == f.at {
			f.observed = q.tape[:len(q.tape):len(q.tape)]
			q.pin(f)
			return
		}
		if f.stockDigest != ([32]byte{}) && q.archive.lastID == sampleID {
			revise = true
		}
	}
	if revise && len(q.tape) > 0 {
		sampledAt = str(q.tape[len(q.tape)-1]["sampledAt"])
		q.tape = slices.Clone(q.tape[:len(q.tape)-1])
		if n := len(q.window); n > 0 && q.window[n-1].clock == s.clock {
			q.window[n-1] = s
		}
	}
	// The comparison window belongs to two observed markets. A security's
	// own last print need not move between them. Keep the closest actual
	// reference at least five minutes back, never across the lunch break.
	if len(q.window) > 0 && !sameSession(q.window[0].clock, s.clock) {
		q.window = nil
	}
	for len(q.window) > 1 && clockSec(s.clock)-clockSec(q.window[1].clock) >= 300 {
		q.window = q.window[1:]
	}
	if len(q.window) > 0 && clockSec(s.clock)-clockSec(q.window[0].clock) >= 300 {
		f.base = q.window[0]
	}
	if len(q.window) == 0 || q.window[len(q.window)-1].clock[:5] != s.clock[:5] {
		q.window = append(q.window, s)
	}
	// Keep the source frontier and the actual observation separately.
	point := obj{"time": s.clock, "sampledAt": sampledAt, "source": "rt_k", "valid": len(f.rows), "total": f.stats["total"], "expected": f.coverage.Expected,
		"sampleOnly": f.stats["sampleOnly"] == true || f.coverage.Comparable < f.coverage.Valid,
		"up":         f.stats["up"], "flat": f.stats["flat"], "down": f.stats["down"], "median": f.stats["median"], "amount": f.stats["amount"],
		"bandTotal": f.limitCoverage, "atUp": f.sent["ztCount"], "atDown": f.sent["dtCount"], "offHigh": f.sent["zbCount"],
		"atLimitPct": f.sent["atLimitPct"], "height": f.sent["height"], "promotion": f.sent["promotion"], "stIncomplete": f.sent["stIncomplete"]}
	point["version"], point["acquiredAt"] = f.at, f.received
	if a := q.archive; a != nil && a.offset >= 0 {
		a.lastID = sampleID
		point["sampleId"] = sampleID
		point["marketAt"] = iso(f.date) + " " + s.clock
		if len(f.coverage.details) > 0 {
			point["exceptions"] = f.coverage.details
		}
		point["basis"] = "广度按有效报价，短线按触板证据排除已知 ST"
		a.pending = append(a.pending, toJSON(point)...)
		a.pending = append(a.pending, '\n')
		trimTapePoint(point)
	}
	// Earlier frames retain their own prefix, including before an enrichment.
	q.tape = append(q.tape, point)
	f.observed = q.tape[:len(q.tape):len(q.tape)]
	q.pin(f)
}
func (q *quoteFeed) pin(f *frame) {
	f.published = time.Now().UnixMilli()
	q.frames = append([]*frame{f}, q.frames[:min(5, len(q.frames))]...)
	q.version++
}

// Intraday rows have already passed per-code time checks. A lower batch
// frontier can be caused by one absent security. Only a regression for the
// same security (or a previous trading day) is disallowed.
func (q *quoteFeed) accept(f *frame) (bool, error) {
	if len(q.frames) > 0 {
		old := q.frames[0]
		if old.date > f.date {
			return false, fmt.Errorf("行情交易日回退 %s", f.date)
		}
		if old.date == f.date {
			if old.digest == f.digest {
				return false, nil
			}
			for _, r := range f.rows {
				a, b := old.depth[r.Code], f.depth[r.Code]
				if b.Time != "" && b.label() < a.label() {
					return false, fmt.Errorf("%s 时点回退 %s", r.Code, b.Time)
				}
			}
		}
	}
	q.keep(f)
	return true, nil
}

func (q *quoteFeed) finish(f *frame, err error, meta obj, elapsed time.Duration) time.Duration {
	defer q.flushTape()
	waiting := time.Now()
	q.mu.Lock()
	defer q.mu.Unlock()
	meta["publishWaitUs"] = time.Since(waiting).Microseconds()
	if err == nil && f != nil {
		var changed bool
		changed, err = q.accept(f)
		if !changed && err == nil && meta["publishedEarly"] != true {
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
	reject := func(codes []string, why string) {
		if joined.failures == nil {
			joined.failures = map[string]string{}
		}
		for _, c := range codes {
			joined.failures[c] = why
		}
	}
	var missing error
	for batch := range slices.Chunk(codes, 5800) {
		v, e := read("rt_k", params{"ts_code": strings.Join(batch, ",")}, rtFields)
		if e != nil {
			missing = e
			reject(batch, "请求失败")
			continue
		}
		if strings.Join(v.Fields, ",") != rtFields {
			reject(batch, "返回字段异常")
			missing = fmt.Errorf("rt_k 字段异常")
			continue
		}
		if v.Has_more || len(v.Items) >= 6000 {
			// Truncation prevents a completeness claim. Keep individually
			// verified codes, with the same duplicate and timestamp checks.
			joined.Has_more = true
			missing = fmt.Errorf("rt_k 返回截断 %d/%d", len(v.Items), len(batch))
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
				if len(r) > 0 && len(r) != len(v.Fields) && want[str(r[0])] {
					reject([]string{str(r[0])}, "原始行字段不全")
				}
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

// Values in a delivery are immutable. Only the producer applies deliveries.
// A same-day failure leaves the corresponding last successful input in place.
type liveInputs struct {
	day         string
	idx, bounds table
	capital     equityData
	st          map[string]bool
	stPartial   bool
	prior       []poolRow
	priorError  string
}

type quoteRound struct {
	liveInputs
	before                       *frame
	u                            *universe
	raw                          table
	received, verified           time.Time
	phase                        string
	meta                         obj
	stockErr                     error
	stockReady                   bool
	projected                    *frame
	capitalChanged, poolsChanged bool
}

// Whole-second provider stamps can lead the receipt clock by a fraction of
// one second. Wait at most to that boundary, then validate against the actual
// clock. Never change a provider stamp or add tolerance to historical replay.
func verifyClock(raw table, column int, received time.Time) time.Time {
	next := received.Truncate(time.Second).Add(time.Second)
	stamp := next.In(sh).Format(time.DateTime)
	for _, r := range raw.Items {
		if len(r) > column && r[column] == stamp {
			time.Sleep(next.Sub(received))
			return now()
		}
	}
	return received
}

func (q *quoteFeed) collect(day, prev, phase string, meta obj) (*frame, error) {
	r := quoteRound{liveInputs: q.inputs, phase: phase, meta: meta}
	if r.day != day {
		r.liveInputs = liveInputs{day: day}
	}
	if old, _ := q.read(""); old != nil && old.date == day {
		r.before = old
	}
	// Workers only return results. No worker writes a frame or shared metadata.
	type delivery func()
	jobs := []func() delivery{
		// rt_idx_k rejects the whole batch when a Beijing code is included.
		func() delivery {
			bj, err := beijingIndex(day, phase)
			return func() {
				if err != nil {
					meta["beijingError"] = err.Error()
					return
				}
				r.idx = mergeIndices(r.idx, bj)
			}
		},
		func() delivery {
			start := time.Now()
			u, err := identities(day)
			var raw table
			if err == nil {
				raw, err = fetchBatch(slices.Sorted(maps.Keys(u.listed)), direct, slices.Collect(maps.Keys(u.suspended))...)
			}
			elapsed := time.Since(start)
			at := now()
			verified := verifyClock(raw, 2, at)
			return func() {
				r.verified = verified
				if verified.After(at) {
					meta["clockWaitMs"] = verified.Sub(at).Milliseconds()
				}
				r.u, r.raw, r.stockErr, r.stockReady, r.received = u, raw, err, true, at
				meta["stockMs"] = elapsed.Milliseconds()
				if err != nil {
					meta["stockError"] = err.Error()
				}
				if next := sessionPhase(verified, day, true); phase == "盘中" && next != phase {
					r.phase = next
					meta["phase"], meta["stage"], meta["preferLive"] = next, tradingStage(verified, true), next == "午休"
				}
			}
		},
		func() delivery {
			start := time.Now()
			idx, err := direct("rt_idx_k", params{"ts_code": idxCodes}, idxFields)
			elapsed := time.Since(start)
			at := now()
			if err == nil {
				idx, err = checkIndex(idx, day, phase, verifyClock(idx, 1, at))
			} else {
				idx = table{}
			}
			return func() {
				meta["indexMs"] = elapsed.Milliseconds()
				if err != nil {
					meta["indexError"] = err.Error()
				}
				if len(idx.Items) > 0 {
					r.idx = mergeIndices(r.idx, idx)
				}
			}
		},
		func() delivery {
			v, e := premarket(day)
			return func() {
				if e != nil {
					meta["capitalError"] = e.Error()
				} else if len(v.rows) > 0 {
					r.capitalChanged = r.capital.digest != v.digest
					r.capital = v
				}
			}
		},
		func() delivery {
			v, e := stockST(day)
			return func() {
				if e != nil {
					meta["stError"] = e.Error()
				}
				if e == nil || len(v) > 0 && r.st == nil {
					r.poolsChanged = true
					r.st, r.stPartial = v, e != nil
				}
			}
		},
		func() delivery {
			v, e := priceBands(day)
			return func() {
				if e != nil {
					meta["limitError"] = e.Error()
				} else if len(v.Items) > 0 {
					r.projected = nil // bands can also resolve references and BSE aliases
					r.bounds = v
				}
			}
		},
		func() delivery {
			v, e := limitList(prev)
			return func() {
				if e != nil {
					meta["priorError"] = e.Error()
				}
				if e == nil || v["zt"] != nil && r.prior == nil {
					r.poolsChanged = true
					r.prior = v["zt"]
					r.priorError = str(meta["priorError"])
				}
			}
		},
	}
	done := make(chan delivery, len(jobs))
	for _, job := range jobs {
		go func() { done <- job() }()
	}
	// Combine simultaneous cache hits. A slower endpoint cannot hold other
	// completed observations until its timeout.
	for pending := len(jobs); pending > 0; {
		(<-done)()
		pending--
		if pending == 0 {
			continue
		}
		timer := time.NewTimer(2 * time.Millisecond)
	drain:
		for pending > 0 {
			select {
			case apply := <-done:
				apply()
				pending--
			case <-timer.C:
				break drain
			}
		}
		timer.Stop()
		if pending > 0 {
			if f, _ := r.project(); f != nil {
				q.mu.Lock()
				if changed, _ := q.accept(f); changed {
					meta["publishedEarly"] = true
					q.state = maps.Clone(meta)
					q.notify()
				}
				q.mu.Unlock()
				q.flushTape()
			}
		}
	}
	q.inputs = r.liveInputs
	return r.project()
}

func beijingIndex(day, phase string) (table, error) {
	const code = "899050.BJ"
	return memo("bj-index:"+day, 10*time.Second, func() (table, error) {
		data, err := quotes(code)
		if err != nil {
			return table{}, err
		}
		r := data[code]
		raw := str(r["time"])
		if r["date"] != day || r["name"] != "北证50" || len(raw) != 6 || num(r["close"]) <= 0 {
			return table{}, fmt.Errorf("北证50 暂无当日报价")
		}
		stamp, ok := rowStamp(day, iso(day)+" "+raw[:2]+":"+raw[2:4]+":"+raw[4:], phase, now())
		if !ok {
			return table{}, fmt.Errorf("北证50 时间无效")
		}
		return table{Items: [][]any{{code, stamp, r["prev"], r["close"], nil}}}, nil
	})
}

// Keep each index's own frontier, independently of the stock round.
func mergeIndices(old, next table) table {
	rows := map[string][]any{}
	for _, t := range []table{old, next} {
		for _, row := range t.Items {
			c := str(row[0])
			if prev := rows[c]; prev == nil || str(row[1]) >= str(prev[1]) {
				if prev != nil && len(prev) == 5 && len(row) == 5 && prev[1] == row[1] {
					row = slices.Clone(row)
					for i := 2; i < 5; i++ {
						if num(row[i]) <= 0 {
							row[i] = prev[i]
						}
					}
				}
				rows[c] = row
			}
		}
	}
	out := table{Fields: next.Fields}
	if len(out.Fields) == 0 {
		out.Fields = old.Fields
	}
	for _, c := range strings.Split(idxCodes+",899050.BJ", ",") {
		if row := rows[c]; row != nil {
			out.Items = append(out.Items, row)
		}
	}
	return out
}

func (r *quoteRound) project() (*frame, error) {
	wall := time.Now()
	st := now()
	stamp := st.Format("2006-01-02 15:04:05.000000000")
	f, e := r.stocks()
	if f == nil {
		if e != nil && len(r.idx.Items) == 0 {
			return nil, e
		}
		if r.before != nil {
			// During an index update keep a distinct, pinned view of the last
			// stock sample. Never advance any stock time to the index time.
			copy := *r.before
			f = &copy
		} else if len(r.idx.Items) > 0 {
			f = &frame{date: r.day, stats: obj{"sampleOnly": true}, sent: obj{"sampleOnly": true}, depth: map[string]l1{}}
			for _, row := range r.idx.Items {
				f.end = max(f.end, str(row[1])[11:])
			}
			f.start = f.end
		} else {
			return nil, e
		}
		if e != nil {
			r.meta["stockError"] = e.Error()
		}
	}
	view := *f // Index-only deliveries share immutable stock data.
	f = &view
	f.at = stamp
	f.index = nil
	f.turnover = indexAmount(r.idx, r.day)
	for _, ind := range indices {
		for _, row := range r.idx.Items {
			if row[0] == ind[0] && num(row[3]) > 0 {
				item := obj{"name": ind[1], "code": ind[0], "time": str(row[1])[11:], "close": row[3]}
				if ind[0] == "899050.BJ" {
					item["source"] = "腾讯行情"
				}
				if num(row[2]) > 0 {
					item["prev"], item["pct"] = row[2], pct(num(row[3]), num(row[2]))
				}
				f.index = append(f.index, item)
			}
		}
	}
	f.digest = sha256.Sum256(toJSON([]any{f.stockDigest, f.factDigest, r.idx.Items}))
	r.meta["computeMs"] = time.Since(wall).Milliseconds()
	if tm, err := time.ParseInLocation(time.DateTime, iso(r.day)+" "+f.end, sh); err == nil {
		r.meta["sourceAgeMs"] = st.Sub(tm).Milliseconds()
		r.meta["spanSeconds"] = clockSec(f.end) - clockSec(f.start)
	}
	return f, nil
}

func (r *quoteRound) stocks() (*frame, error) {
	if !r.stockReady || r.u == nil {
		return nil, r.stockErr
	}
	if len(r.raw.Items) == 0 && r.stockErr != nil {
		cv := r.u.inspect(r.raw, r.phase, r.received, nil, nil)
		r.meta["failedCoverage"], r.meta["failedDetails"] = cv, cv.details
		return nil, r.stockErr
	}
	if r.projected != nil {
		if !r.capitalChanged && !r.poolsChanged {
			return r.projected, nil
		}
		f := *r.projected
		f.rows = slices.Clone(f.rows)
		if r.capitalChanged {
			f.shares = r.capital.rows
			for i := range f.rows {
				row := &f.rows[i]
				row.Cap, row.Turn = nil, nil
				row.applyFloating(f.shares[row.Code].floating)
			}
		}
		return r.finishStocks(&f), nil
	}
	u := r.u.withBands(r.bounds)
	usable := table{Fields: r.raw.Fields}
	atClock := r.verified
	if atClock.IsZero() {
		atClock = r.received
	}
	cv := u.inspect(r.raw, r.phase, atClock, r.before, &usable)
	r.meta["attemptCoverage"], r.meta["staleCodes"] = cv, cv.BadTime
	at := r.received.Format("2006-01-02 15:04:05.000")
	f, e := parseFrame(u, usable, at)
	if e != nil {
		if len(cv.books) == 0 && cv.BadTime > 0 && r.before != nil {
			// A round containing only older packets has no current price sample.
			f = &frame{identity: u, date: u.day, start: r.before.start, end: r.before.end}
		} else if len(cv.books) == 0 {
			if cv.err() != nil {
				return nil, cv.err()
			}
			return nil, e
		}
		if f == nil {
			f = &frame{identity: u, date: u.day, start: "23:59:59"}
		}
		for _, row := range cv.books {
			tm := str(row[2])[11:]
			f.start = min(f.start, tm)
			f.end = max(f.end, tm)
		}
	}
	f.received = at
	f.stockDigest = sha256.Sum256(toJSON([]any{usable.Items, cv.books, cv.sourceTimes}))
	f.coverage, f.total, f.lagging, f.suspended = cv, cv.Listed, cv.BadTime, u.suspended
	f.shares, f.st, f.stPartial = r.capital.rows, r.st, r.stPartial
	f.depth = make(map[string]l1, len(usable.Items)+len(cv.books))
	for _, rows := range [][][]any{usable.Items, cv.books} {
		for _, row := range rows {
			f.depth[str(row[0])] = readBook(row, cv.sourceTimes[str(row[0])])
		}
	}
	f.applyLiveFacts(directory{Names: u.names})
	f.retain(r.before)
	r.poolsChanged = true
	return r.finishStocks(f), nil
}

func (r *quoteRound) finishStocks(f *frame) *frame {
	if r.poolsChanged {
		f.st, f.stPartial = r.st, r.stPartial
		f.priorError = r.priorError
		f.enrich(r.prior, r.bounds)
	}
	cv := f.coverage
	f.factDigest = sha256.Sum256(toJSON([]any{r.bounds.Items, r.prior, r.priorError, r.capital.digest, r.st, r.stPartial, cv, cv.untradedRefs, cv.details}))
	builds.Add(1)
	r.projected = f
	r.capitalChanged, r.poolsChanged = false, false
	return f
}

func readBook(r []any, raw string) l1 {
	book := slices.Clone(r[10:])
	for i, x := range book {
		if !numberPresent(x) || num(x) < 0 {
			book[i] = nil
		}
	}
	var rawTrades any
	if book[0] == 0.0 && num(r[8]) > 0 && num(r[9]) > 0 {
		rawTrades, book[0] = book[0], nil
	}
	if raw == "" {
		raw = str(r[2])
	}
	return l1{Time: str(r[2]), SourceTime: raw, RawTrades: rawTrades, Trades: book[0], Bid: book[1], BidSize: book[2], Ask: book[3], AskSize: book[4]}
}

// Only same-day, still listed observations survive. A new current row
// inherits evidence of a hit, never a synthetic cumulative OHLC.
func (f *frame) retain(prev *frame) {
	f.carried = map[string]quote{}
	current := make(map[string]*quote, len(f.rows))
	for i := range f.rows {
		q := &f.rows[i]
		q.seenHigh = max(q.High, q.Close, q.Open)
		current[q.Code] = q
	}
	if prev != nil && prev.date == f.date && !prev.replay {
		merge := func(old quote) {
			c := old.Code
			if q := current[c]; q != nil {
				q.seenHigh = max(q.seenHigh, old.seenHigh, old.High, old.Close)
				if q.High > 0 && q.High < q.seenHigh {
					q.High = 0
				}
				if f.stockDigest == prev.stockDigest {
					q.observedAt = old.observedAt
				}
				return
			}
			if !f.identity.listed[c] || f.suspended[c] {
				return
			}
			old.retained = true
			old.Pool, old.Level, old.Bin = "", 0, ""
			f.carried[c] = old
		}
		for _, old := range prev.rows {
			merge(old)
		}
		for _, old := range prev.carried {
			merge(old)
		}
		for c, book := range prev.depth {
			if _, ok := f.depth[c]; !ok && f.identity.listed[c] {
				f.depth[c] = book
			}
		}
	}
	for _, row := range f.coverage.books {
		c := str(row[0])
		if numberPresent(row[5]) && num(row[5]) > 0 && (num(row[8]) > 0 || num(row[9]) > 0) && row[8] != 0.0 {
			old := f.carried[c]
			old.Code, old.retained, old.seenHigh = c, true, max(old.seenHigh, num(row[5]))
			f.carried[c] = old
		}
	}
}

func (f *frame) displayRows() []quote {
	if len(f.carried) == 0 {
		return f.rows
	}
	rows := slices.Clip(f.rows)
	for _, c := range slices.Sorted(maps.Keys(f.carried)) {
		if q := f.carried[c]; q.Close > 0 {
			rows = append(rows, q)
		}
	}
	return rows
}

func (f *frame) lookup(code string) (quote, bool) {
	if q, ok := f.carried[code]; ok {
		return q, true
	}
	for i := range f.rows {
		if f.rows[i].Code == code {
			return f.rows[i], true
		}
	}
	return quote{}, false
}

func checkIndex(t table, day, phase string, at time.Time) (table, error) {
	if strings.Join(t.Fields, ",") != idxFields {
		return table{}, fmt.Errorf("指数字段异常")
	}
	codes := strings.Split(idxCodes, ",")
	rows := map[string][]any{}
	for _, row := range t.Items {
		if len(row) != 5 {
			continue
		}
		effective, ok := rowStamp(day, str(row[1]), phase, at)
		if !ok {
			continue
		}
		if effective != str(row[1]) {
			row = slices.Clone(row)
			row[1] = effective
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
	if t.Has_more {
		out.Has_more = true
		return out, fmt.Errorf("指数返回截断，已取得 %d/%d", len(out.Items), len(codes))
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

// rt_k labels are not verified boundary trades. Poll within the time
// budget only, independently of any daily publication.
func syncStage(phase string, at time.Time) string {
	hm := at.In(sh).Format("15:04")
	switch phase {
	case "盘中":
		return "live"
	case "午休":
		if hm < "12:10" {
			return "lunch"
		}
		if hm >= "12:55" {
			return "warmup"
		}
		return "paused"
	case "已收盘":
		if hm >= "15:00" && hm < "15:30" {
			return "closing"
		}
		return "maintenance"
	}
	return "idle"
}
func (q *quoteFeed) due(phase, day string, at time.Time) bool {
	if day != at.In(sh).Format("20060102") {
		return false
	}
	switch syncStage(phase, at) {
	case "live":
		return true
	case "lunch", "closing", "warmup":
		return q.lastSync.IsZero() || q.state["sync"] != syncStage(phase, at) || at.Sub(q.lastSync) >= time.Minute
	}
	return false
}

func (q *quoteFeed) step() time.Duration {
	began := time.Now()
	start := now()
	days, e := calendar()
	info := obj{"started": start.Format(time.DateTime)}
	if e != nil {
		return q.finish(nil, e, info, time.Since(began))
	}
	s := session(days)
	phase := str(s["phase"])
	day := days[0]
	info["phase"], info["stage"], info["date"], info["preferLive"] = phase, s["stage"], day, s["preferLive"]
	info["sync"] = syncStage(phase, start)
	if q.due(phase, day, start) {
		q.lastSync = start
		wall := time.Now()
		f, e := q.collect(day, previousDay(days, day), phase, info)
		delay := q.finish(f, e, info, time.Since(wall))
		if phase != "盘中" {
			return time.Minute
		}
		return delay
	}
	q.mu.Lock()
	if q.state["sync"] != info["sync"] || q.state["stage"] != s["stage"] || q.state["phase"] != phase || q.state["preferLive"] != s["preferLive"] || q.state["date"] != day {
		if phase == "午休" && q.state["date"] == day && q.state["error"] != nil {
			info["error"] = q.state["error"]
		}
		q.state = info
		q.notify()
	}
	q.mu.Unlock()
	return start.Truncate(time.Minute).Add(time.Minute).Sub(start) + 100*time.Millisecond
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
	if f != nil {
		s["observed"] = f.observed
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
				} else if observation, ok := f.carried[code]; ok {
					b := f.limits[code]
					s["touched"] = observation.events(b[0], b[1], f.free[code]).touched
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
	if q, ok := f.lookup(code); ok && q.Close > 0 {
		bar := obj{"tsCode": code, "date": f.date, "asof": f.at, "tradeTime": f.depth[code].Time, "source": "rt_k", "period": "dayToDate", "final": false, "adjustment": "none", "open": q.Open, "high": q.High, "low": q.Low, "close": q.Close, "preClose": q.Prev, "priceUnit": "CNY", "volumeShares": q.Shares, "amountYuan": q.Amount}
		if q.observedAt != "" {
			bar["observedAt"], bar["updated"] = q.observedAt, !q.retained
			bar["tradeTime"] = iso(f.date) + " " + q.stamp
		}
		b := f.limits[code]
		e := q.events(b[0], b[1], f.free[code])
		bar["touched"], bar["atUp"], bar["atDown"], bar["opened"] = e.touched, e.upper, e.lower, e.opened
		if q.retained {
			q.retained = false
			last := q.events(b[0], b[1], f.free[code])
			bar["lastAtUp"], bar["lastAtDown"] = last.upper, last.lower
		}
		if raw := q.sourceTime; raw != "" {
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
