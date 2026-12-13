package main

import (
	"cmp"
	"context"
	"crypto/sha256"
	"fmt"
	"maps"
	"math"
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
	partial *frame // Latest usable subset. Never advances the market version or comparison window.
	window  []*sample
	tape    []obj
	state   obj
	changed chan struct{}
	delay   time.Duration
	version uint64
}

var stream = quoteFeed{changed: make(chan struct{}), state: obj{}}

type l1 struct {
	Time      string `json:"tradeTime"`
	RawTrades any    `json:"rawTrades,omitempty"`
	Trades    any    `json:"trades"`
	Bid       any    `json:"bidPrice1"`
	BidSize   any    `json:"bidVolume1"`
	Ask       any    `json:"askPrice1"`
	AskSize   any    `json:"askVolume1"`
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
		if stamp := f.depth[q.Code].Time; len(stamp) == 19 {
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
	s := maps.Clone(q.state)
	s["version"] = q.version
	s["available"] = false
	s["serverMs"] = time.Now().UnixMilli()
	if f := q.partial; f != nil && f.date == s["date"] {
		s["sampleAt"] = f.at
		s["samplePublishedMs"] = f.published
		s["sampleCount"] = len(f.rows)
	}
	if len(q.frames) > 0 && (s["date"] == nil || s["date"] == q.frames[0].date) {
		f := q.frames[0]
		s["at"], s["day"], s["end"], s["start"] = f.at, f.date, f.end, f.start
		s["publishedMs"] = f.published
		s["available"] = true
		s["valid"], s["directory"] = len(f.rows), f.total
		s["stale"] = s["error"] != nil || !sourceClock(f.date, iso(f.date)+" "+f.start, str(s["phase"]), now())
		s["coverage"] = f.coverage
		if stamp, e := time.ParseInLocation(time.DateTime, iso(f.date)+" "+f.end, sh); e == nil {
			s["lastSourceAgeMs"] = now().Sub(stamp).Milliseconds()
		}
		if s["staleCodes"] == nil {
			s["staleCodes"] = f.lagging
		}
		closed.Lock()
		if closed.day == f.date {
			s["minute"] = closed.last
		}
		closed.Unlock()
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
	point := obj{"time": s.clock, "median": f.stats["median"], "up": f.stats["up"], "down": f.stats["down"], "amount": f.stats["amount"], "atUp": f.sent["ztCount"], "valid": len(f.rows)}
	if n := len(q.tape); n > 0 && str(q.tape[n-1]["time"])[:5] == s.clock[:5] {
		q.tape[n-1] = point
	} else {
		q.tape = append(q.tape, point)
	}
	if len(q.tape) > 242 {
		q.tape = q.tape[1:]
	}
	f.published = time.Now().UnixMilli()
	q.frames = append([]*frame{f}, q.frames[:min(5, len(q.frames))]...)
	q.version++
}
func (q *quoteFeed) finish(f *frame, err error, meta obj, elapsed time.Duration) time.Duration {
	q.mu.Lock()
	defer q.mu.Unlock()
	if len(q.frames) > 0 && err == nil {
		old := q.frames[0]
		if old.date == f.date && old.end > f.end {
			err = fmt.Errorf("行情源时点回退 %s → %s", old.end, f.end)
		}
		if old.date > f.date {
			err = fmt.Errorf("行情交易日回退 %s", f.date)
		}
		if old.date == f.date && err == nil {
			for c, prev := range old.depth {
				x, ok := f.depth[c]
				if !ok && f.suspended[c] {
					continue
				}
				if !ok || x.Time < prev.Time {
					err = fmt.Errorf("个股时间回退或缺失 %s %s", c, x.Time)
					break
				}
			}
		}
		if err == nil && old.date == f.date && (f.coverage.NoTrade > 0 || len(f.rows) < len(old.rows)) {
			valid := map[string]bool{}
			for _, r := range f.rows {
				valid[r.Code] = true
			}
			for _, row := range old.rows {
				c := row.Code
				if !valid[c] {
					err = fmt.Errorf("已成交证券退回无成交 %s", c)
					break
				}
			}
		}
		if err == nil && old.date == f.date && old.digest == f.digest {
			meta["duplicate"] = true
		}
	}
	// Keep a labelled sample on a coverage failure, separate from the last
	// complete result. No valid rows or a transport failure cannot replace it.
	if err == nil {
		q.partial = nil
	} else if f != nil && f.coverage.err() != nil && f.stats != nil && len(f.rows) > 0 {
		meta["sampleReceived"] = true
		if q.partial == nil || q.partial.date != f.date || q.partial.digest != f.digest {
			f.published = time.Now().UnixMilli()
			f.sample = takeSample(f)
			q.partial = f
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
			return joined, e
		}
		if strings.Join(v.Fields, ",") != rtFields || v.Has_more || len(v.Items) > len(batch) || len(v.Items) >= 6000 {
			return joined, fmt.Errorf("rt_k 返回 %d/%d 或字段、分页异常", len(v.Items), len(batch))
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
	meta["requested"] = len(codes)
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
	priorFrame, _ := latest()
	usable := table{Fields: t.Fields}
	u = u.withBands(bounds)
	cv := u.inspect(t, phase, st, priorFrame, &usable)
	if err != nil && cv.err() == nil {
		cv.State = "partial"
		cv.Truncated = true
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
	f.limits = map[string][2]float64{}
	f.st = stList
	f.stPartial = stErr != nil
	if stErr != nil {
		meta["stError"] = stErr.Error()
	}
	if capitalErr != nil {
		meta["capitalError"] = capitalErr.Error()
	}
	f.depth = make(map[string]l1, len(t.Items))
	gaps := 0
	for _, r := range t.Items {
		book := slices.Clone(r[10:])
		gap := false
		for i, x := range book {
			if !numberPresent(x) || num(x) < 0 {
				book[i] = nil
				gap = true
			}
		}
		if gap {
			gaps++
		}
		// The BSE supplied num=0 even for positive volume and value.
		var rawTrades any
		if book[0] == 0.0 && num(r[8]) > 0 && num(r[9]) > 0 {
			rawTrades, book[0] = book[0], nil
		}
		f.depth[str(r[0])] = l1{Time: str(r[2]), RawTrades: rawTrades, Trades: book[0], Bid: book[1], BidSize: book[2], Ask: book[3], AskSize: book[4]}
	}
	meta["level1Gaps"] = gaps
	matched, conflicts := 0, 0
	for _, row := range bounds.Items {
		c := str(row[0])
		if num(row[3]) > num(row[2]) && num(row[2]) > num(row[4]) && num(row[4]) > 0 {
			f.limits[c] = [2]float64{num(row[3]), num(row[4])}
		}
		if x, ok := f.shares[c]; ok && x.upper > 0 && x.lower > 0 {
			matched++
			if x.upper != num(row[3]) || x.lower != num(row[4]) {
				conflicts++
			}
		}
	}
	meta["premarketMatched"], meta["limitConflicts"] = matched, conflicts
	for i := range f.rows {
		f.rows[i].Spell = d.Names[f.rows[i].Code].Spell
	}
	if idxErr == nil {
		idxErr = checkIndex(idx, day, phase, st)
	}
	if idxErr != nil {
		meta["indexError"] = idxErr.Error()
		idx = table{}
	} else {
		slices.SortFunc(idx.Items, func(a, b []any) int { return cmp.Compare(str(a[0]), str(b[0])) })
		f.turnover = indexAmount(idx, day)
		for _, ind := range indices[:4] {
			for _, r := range idx.Items {
				if r[0] == ind[0] {
					f.index = append(f.index, obj{"name": ind[1], "code": ind[0], "time": str(r[1])[11:], "prev": r[2], "close": r[3], "pct": round((num(r[3])/num(r[2])-1)*100, 4)})
				}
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
	// A corrected trading reference can change dependent statistics even
	// when the raw tick has not changed.
	f.digest = sha256.Sum256(toJSON([]any{t.Items, idx.Items, bounds.Items, f.limitCoverage, len(prior["zt"]), capital.digest, stList, f.stPartial, cv}))
	builds.Add(1)
	meta["computeMs"] = time.Since(st).Milliseconds()
	if tm, err := time.ParseInLocation(time.DateTime, iso(day)+" "+f.end, sh); err == nil {
		meta["sourceAgeMs"] = st.Sub(tm).Milliseconds()
		meta["spanSeconds"] = clockSec(f.end) - clockSec(f.start)
	}
	return f, cv.err()
}
func checkIndex(t table, day, phase string, at time.Time) error {
	if strings.Join(t.Fields, ",") != idxFields || len(t.Items) != 5 || t.Has_more {
		return fmt.Errorf("指数覆盖 %d/5", len(t.Items))
	}
	seen := map[string]bool{}
	for _, r := range t.Items {
		if len(r) != 5 {
			return fmt.Errorf("指数残行")
		}
		c, s := str(r[0]), str(r[1])
		if seen[c] || !slices.Contains(strings.Split(idxCodes, ","), c) || len(s) != 19 || s[:10] != iso(day) || num(r[2]) <= 0 || num(r[3]) <= 0 || !sourceClock(day, s, phase, at) {
			return fmt.Errorf("指数缺失或时点异常 %s %s", c, s)
		}
		seen[c] = true
	}
	return nil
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
		return end < "11:30:00"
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
		if phase == "已收盘" {
			end = old.start
		}
	}
	// Acquire the session-end observation even if the closing file is late.
	// A partial daily response cannot stand in for the missing end frame.
	need := due(phase, day, end, start)
	if need && phase == "已收盘" {
		_, cv, err := observedDaily(day)
		need = err != nil || cv.err() != nil
	}
	if need {
		f, e := loadQuotes(day, previousDay(days, day), phase, info)
		if e == nil && phase == "已收盘" && due(phase, day, f.start, start) {
			e = fmt.Errorf("等待时段末快照，数据仅到 %s", f.end)
		}
		delay := q.finish(f, e, info, time.Since(start))
		if e == nil && info["error"] == nil {
			refreshMinute(f, previousDay(days, day), min(cutoff(day, now()), f.end[:5]))
		}
		return delay
	}
	q.mu.Lock()
	if q.state["stage"] != s["stage"] || q.state["phase"] != phase || q.state["preferLive"] != s["preferLive"] || q.state["date"] != day {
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
		s["publishedMs"] = f.published
	}
	if f != nil {
		s["observed"] = slices.Clone(stream.tape)
		if f.base != nil {
			s["compareFrom"] = f.base.clock
		}
		if code != "" {
			if top, ok := f.depth[code]; ok {
				s["code"], s["level1"] = code, top
				f.changes(code, s)
				if bar := f.dayBar(code); bar != nil {
					s["dayBar"] = bar
				} else if f.suspended[code] {
					s["priceState"] = "suspended"
				} else {
					s["priceState"] = "noTrade"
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
		bar := obj{"tsCode": code, "date": f.date, "asof": f.at, "tradeTime": f.depth[code].Time, "source": "rt_k", "period": "dayToDate", "final": false, "adjustment": "none", "open": q.Open, "high": q.High, "low": q.Low, "close": q.Close, "preClose": q.Prev, "priceUnit": "CNY", "volumeShares": math.Round(q.Vol * 100), "amountYuan": q.Amount}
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
			if x, ok := f.shares[code]; ok && x.upper > 0 && x.lower > 0 {
				bar["premarketBandsMatch"] = x.upper == b[0] && x.lower == b[1]
			}
		}
		return bar
	}
	return nil
}
