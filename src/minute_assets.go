package main

import (
	"cmp"
	"fmt"
	studies "guanlanweb/studies"
	"log"
	"maps"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Unadjusted regular-session bars. Keep the provider timestamp on disk,
// including the separate BJ auction. Relabel only a consumer's view.
type minuteKey struct {
	code, day, period string
	index             bool
}

func (k minuteKey) feed() string {
	if k.index {
		return "idx_mins"
	}
	return "stk_mins"
}
func (k minuteKey) realtime() string {
	if k.index {
		return "rt_idx_min"
	}
	return "rt_min"
}
func (k minuteKey) path() string {
	return cachePath("minute-v1|" + k.feed() + "|" + k.code + "|" + k.day + "|" + k.period)
}

type minuteRecord struct {
	Row      []any
	Official bool
	Received string
}
type minuteAnchor struct {
	Shares, Amount float64
	Source         string
}
type minuteFile struct {
	Bars    map[string]minuteRecord
	Anchors map[string]minuteAnchor
}
type minuteDay struct {
	minuteFile
	once            sync.Once
	regular         table
	source, mixedAt string
}
type minuteSlot struct {
	asset          *minuteDay
	failure        error
	busy           chan struct{}
	used           time.Time
	request        minuteRead
	retry          time.Time
	attempts       int
	dirty, pending bool
}

var minuteCache struct {
	sync.Mutex
	root  string
	slots map[minuteKey]*minuteSlot
}
var minuteWrites, minuteCalculations atomic.Int64

// Reserve the whole requested set or none of it. A single-code reader
// and a market batch can overlap without circular waits or duplicate I/O.
func reserveMinutes(keys []minuteKey) ([]*minuteSlot, func()) {
	for {
		minuteCache.Lock()
		if minuteCache.root != dir || minuteCache.slots == nil {
			minuteCache.slots = map[minuteKey]*minuteSlot{}
			minuteCache.root = dir
		}
		var wait chan struct{}
		for _, k := range keys {
			if s := minuteCache.slots[k]; s != nil && s.busy != nil {
				wait = s.busy
				break
			}
		}
		if wait != nil {
			minuteCache.Unlock()
			<-wait
			continue
		}
		if len(minuteCache.slots) > 1024 {
			oldest := time.Now().Add(-time.Minute)
			for k, s := range minuteCache.slots {
				if s.busy == nil && !s.dirty && !s.pending && (s.used.Before(oldest) || len(minuteCache.slots) > 2048) {
					delete(minuteCache.slots, k)
				}
			}
		}
		done := make(chan struct{})
		slots := make([]*minuteSlot, len(keys))
		for i, k := range keys {
			s := minuteCache.slots[k]
			if s == nil {
				s = new(minuteSlot)
				minuteCache.slots[k] = s
			}
			s.busy = done
			slots[i] = s
		}
		minuteCache.Unlock()
		for i, s := range slots {
			if s.asset != nil {
				continue
			}
			var f minuteFile
			if dir != "" {
				f, _ = readCached[minuteFile](keys[i].path(), 0)
			}
			for clock, r := range f.Bars {
				if !keys[i].validRow(r.Row) || str(r.Row[1])[11:16] != clock {
					delete(f.Bars, clock)
				}
			}
			for clock, a := range f.Anchors {
				if !keys[i].validAnchor(iso(keys[i].day)+" "+clock+":00", a) {
					delete(f.Anchors, clock)
				}
			}
			if f.Bars == nil {
				f.Bars = map[string]minuteRecord{}
			}
			s.asset = &minuteDay{minuteFile: f}
		}
		return slots, func() {
			minuteCache.Lock()
			for _, s := range slots {
				s.busy = nil
				s.used = time.Now()
			}
			close(done)
			minuteCache.Unlock()
		}
	}
}

type minuteSpan struct{ from, to string }

func (k minuteKey) spans(a *minuteDay, from, through string) []minuteSpan {
	step, _ := strconv.Atoi(k.period)
	grid := sessionKeys(step, through)
	if len(grid) == 0 {
		return nil
	}
	if end := minuteEnd(k.feed(), k.code, k.period, through); end > through {
		grid = append(grid, end)
	}
	var out []minuteSpan
	for i, t := range grid {
		if t < from {
			continue
		}
		r, ok := a.Bars[t]
		if ok && r.Row[6] == 0. && r.Row[7] == 0. {
			continue
		}
		missing := !ok || r.Row[5] == nil || r.Row[7] == nil || !k.index && (r.Row[2] == nil || r.Row[3] == nil || r.Row[4] == nil || r.Row[6] == nil)
		if !missing {
			continue
		}
		if len(out) > 0 && i > 0 && out[len(out)-1].to == grid[i-1] {
			out[len(out)-1].to = t
		} else {
			out = append(out, minuteSpan{t, t})
		}
	}
	if len(out) == 0 {
		return nil
	}
	// The last observed bar may have been forming. Overlap it only for
	// a tail extension, never for an isolated gap or a complete window.
	tail := &out[len(out)-1]
	if tail.to == grid[len(grid)-1] {
		if i := slices.Index(grid, tail.from); i > 0 && grid[i-1] >= from && a.Bars[tail.from].Row == nil {
			tail.from = grid[i-1]
		}
	}
	if len(a.Bars) == 0 && from < out[0].from {
		out[0].from = from
	}
	// Coalesce a badly fragmented window into a bounded repair.
	if len(out) > 4 {
		return []minuteSpan{{out[0].from, tail.to}}
	}
	return out
}

func (k minuteKey) validRow(row []any) bool {
	if len(row) != 8 || row[0] != k.code {
		return false
	}
	stamp := str(row[1])
	if len(stamp) != 19 || stamp[:10] != iso(k.day) {
		return false
	}
	step, _ := strconv.Atoi(k.period)
	if !closedSlot(stamp, step) && !(stamp[11:] == "15:01:00" && minuteEnd(k.feed(), k.code, k.period, "15:00") == "15:01") {
		return false
	}
	for i, v := range row[2:] {
		if numberPresent(v) && (num(v) > 0 || i >= 4 && num(v) == 0) {
			return true
		}
	}
	return false
}

// Each revision creates an immutable view. A late realtime response can
// fill missing bars, never overwrite an already published historical bar.
func (k minuteKey) merge(prev *minuteDay, rows [][]any, official bool, stamp string) (*minuteDay, bool) {
	unique := make(map[string][]any, len(rows))
	partial := false
	for _, r := range rows {
		if !k.validRow(r) {
			partial = true
			continue
		}
		clock := str(r[1])[11:16]
		if _, dup := unique[clock]; dup {
			unique[clock] = nil
			partial = true
		} else {
			unique[clock] = r
		}
	}
	next := prev
	for clock, r := range unique {
		if r == nil {
			continue
		}
		old := prev.Bars[clock]
		if old.Official && !official {
			continue
		}
		r = slices.Clone(r)
		for i := 2; i < 8; i++ {
			if !numberPresent(r[i]) || num(r[i]) < 0 || i < 6 && num(r[i]) == 0 {
				r[i] = nil
				if old.Row != nil {
					r[i] = old.Row[i]
				}
			}
		}
		badHigh, badLow := invalidExtremes(num(r[2]), num(r[3]), num(r[4]), num(r[5]))
		if badHigh {
			r[3] = nil
		}
		if badLow {
			r[4] = nil
		}
		if old.Official == official && slices.Equal(r, old.Row) {
			continue
		}
		if next == prev {
			next = &minuteDay{minuteFile: minuteFile{maps.Clone(prev.Bars), prev.Anchors}}
		}
		next.Bars[clock] = minuteRecord{r, official, stamp}
	}
	return next, partial
}

func (s *minuteSlot) publish(k minuteKey, next *minuteDay) {
	changed := s.asset != next
	if !changed && !s.dirty {
		return
	}
	s.asset = next
	if dir != "" {
		err := save(k.path(), toJSON(next.minuteFile))
		s.dirty = err != nil
		if err != nil {
			log.Print("分钟保存失败 ", err)
		} else {
			minuteWrites.Add(1)
		}
	}
}

func (k minuteKey) firstRead(p params) (table, bool) {
	// Migrate a matching previously cached range once, without issuing a
	// second provider request or writing a new query-shaped blob.
	key := k.feed() + string(toJSON(p)) + chartMinuteFields
	if dir == "" {
		return table{}, false
	}
	if t, ok := readCached[table](cachePath("ts2"+key), 0); ok && (len(t.Fields) == 0 || strings.Join(t.Fields, ",") == chartMinuteFields) {
		return t, true
	}
	return table{}, false
}

// One request may contain many securities (replay / board), or many
// dates (chart). Only the intersection actually requested is admitted.
func fetchMinuteSpan(keys []minuteKey, span minuteSpan, legacy bool) (map[minuteKey][][]any, bool, error) {
	first, last := keys[0], keys[len(keys)-1]
	codes := []string{}
	allowed := map[minuteKey]bool{}
	for _, k := range keys {
		allowed[k] = true
		if len(codes) == 0 || codes[len(codes)-1] != k.code {
			codes = append(codes, k.code)
		}
	}
	p := params{"ts_code": strings.Join(codes, ","), "freq": first.period + "min", "start_date": iso(first.day) + " " + span.from + ":00", "end_date": iso(last.day) + " " + span.to + ":00"}
	datasetReads.add(first.feed())
	var raw table
	var ok bool
	if legacy {
		raw, ok = first.firstRead(p)
	}
	if !ok {
		var err error
		raw, err = requestPages(first.feed(), p, chartMinuteFields)
		if err != nil {
			return nil, true, err
		}
	}
	if len(raw.Items) == 0 {
		return nil, true, fmt.Errorf("%s 暂无记录", first.feed())
	}
	out := map[minuteKey][][]any{}
	partial := raw.Has_more
	for _, r := range raw.Items {
		if len(r) != 8 {
			partial = true
			continue
		}
		stamp := str(r[1])
		if len(stamp) != 19 || stamp < p["start_date"] || stamp > p["end_date"] {
			partial = true
			continue
		}
		k := minuteKey{str(r[0]), strings.ReplaceAll(stamp[:10], "-", ""), first.period, first.index}
		if !allowed[k] {
			partial = true
			continue
		}
		out[k] = append(out[k], r)
	}
	return out, partial, nil
}

type minuteRead struct {
	current, force, batch, history, repair, localOnly bool
	from, through                                     string
}

// A batch groups identical missing intervals. Realtime day feeds are
// single-symbol only. A market replay must never fan out into live calls.
func readMinuteAssets(keys []minuteKey, req minuteRead) ([]*minuteDay, bool, error) {
	if len(keys) == 0 {
		return nil, false, fmt.Errorf("分钟范围为空")
	}
	slots, release := reserveMinutes(keys)
	defer release()
	assets := make([]*minuteDay, len(keys))
	if req.localOnly {
		partial := false
		for i, s := range slots {
			assets[i] = s.asset
			partial = partial || len(s.asset.Bars) == 0
		}
		return assets, partial, nil
	}
	wanted := map[minuteSpan][]minuteKey{}
	byKey := map[minuteKey]int{}
	var partial bool
	var failure error
	// The initial day and a lagging tail use the same realtime response.
	readLive := func(i int, k minuteKey) {
		if rt, err := currentBars(k.realtime(), k.code, k.day, req.through, k.period, req.current); err == nil {
			var rejected bool
			assets[i], rejected = k.merge(assets[i], rt.Items, false, now().Format(time.DateTime))
			partial = partial || rejected || rt.Has_more
		} else {
			failure = err
		}
	}
	attempted := make([]bool, len(keys))
	for i, k := range keys {
		s := slots[i]
		byKey[k] = i
		assets[i] = s.asset
		if req.current && !req.batch && k.day == today() {
			watchMinutes(k)
		}
		covered := s.request.through >= req.through && max("09:30", s.request.from) <= max("09:30", req.from)
		tryLive := req.current && !req.batch && len(s.asset.Bars) == 0 && s.request.batch
		if !req.force && covered && now().Before(s.retry) && !tryLive {
			missing := len(k.spans(s.asset, req.from, req.through)) > 0
			if k.index && missing && len(keys) == 1 {
				failure = s.failure
			}
			partial = partial || missing
			continue
		}
		spans := k.spans(s.asset, req.from, req.through)
		if req.repair && (!s.pending || s.request.through != req.through) {
			continue
		}
		if req.current && !req.batch && !req.force && daySequence(k.day, req.through) && len(spans) == 0 {
			if row := s.asset.Bars[req.through]; row.Row != nil && !row.Official {
				spans = []minuteSpan{{req.through, req.through}}
			}
		}
		if req.force {
			spans = []minuteSpan{{req.from, minuteEnd(k.feed(), k.code, k.period, req.through)}}
		}
		if len(spans) == 0 {
			continue
		}
		attempted[i] = true
		if len(s.asset.Bars) == 0 && !req.batch && !req.force && (daySequence(k.day, req.through) || tryLive && req.through == "15:00") {
			readLive(i, k)
			if len(assets[i].Bars) > 0 {
				continue
			}
		}
		if tryLive && now().Before(s.retry) {
			continue
		}
		for _, span := range spans {
			wanted[span] = append(wanted[span], k)
		}
	}
	for span, group := range wanted {
		for len(group) > 0 {
			n := min(len(group), 1000)
			if req.history {
				if span.from != "09:30" || span.to < "15:00" {
					n = 1
				}
				// Only contiguous missing days may share a provider window.
				for j := 1; j < n; j++ {
					if byKey[group[j]] != byKey[group[j-1]]+1 {
						n = j
						break
					}
				}
			}
			batch := group[:n]
			group = group[n:]
			legacy := !req.force
			for _, k := range batch {
				if assets[byKey[k]].Bars[span.to].Row != nil {
					legacy = false
				}
			}
			received, incomplete, e := fetchMinuteSpan(batch, span, legacy)
			stamp := now().Format(time.DateTime)
			if e != nil {
				failure = e
			}
			partial = partial || incomplete
			for _, k := range batch {
				i := byKey[k]
				assets[i], incomplete = k.merge(assets[i], received[k], true, stamp)
				partial = partial || incomplete
			}
		}
	}
	count := 0
	var changed []minuteKey
	for i, k := range keys {
		s := slots[i]
		// Intraday historical data can lag the already closed slot.
		lag := len(s.asset.Bars) > 0 && daySequence(k.day, req.through)
		closeTail := k.day == today() && req.through == "15:00" && (k.index || len(assets[i].Bars) == 0)
		missing := attempted[i] && len(k.spans(assets[i], req.from, req.through)) > 0
		// Historical minutes can remain empty after 15:00. The day feed
		// continues to publish closing auction bars and revisions.
		revise := closeTail && k.index && req.force && !assets[i].Bars["15:00"].Official
		if !req.batch && req.current && len(wanted) > 0 && (revise || missing && (lag || closeTail)) {
			before := assets[i]
			readLive(i, k)
			if before != assets[i] {
				missing = len(k.spans(assets[i], req.from, req.through)) > 0
			}
		}
		count += len(assets[i].Bars)
		if assets[i] != s.asset && (req.force || req.repair || len(s.asset.Bars) > 0 || !s.retry.IsZero()) {
			changed = append(changed, k)
		}
		s.publish(k, assets[i])
		if !attempted[i] {
			continue
		}
		partial = partial || missing
		if req.repair {
			s.attempts = min(s.attempts+1, 3)
		} else {
			s.attempts = 0
		}
		if k.index && len(keys) == 1 {
			// A failed history lookup can be repaired by the same round's
			// realtime feed. The first reader and cache hits must agree.
			if !missing {
				failure = nil
			}
			s.failure = failure
		}
		s.request = req
		s.retry = now().Add(20 * time.Second << s.attempts)
		// A watched closing series already has a dedicated revision sweep.
		watched := req.current && k.day == today() && req.through == "15:00"
		s.pending = missing && s.attempts < 3 && !req.force && !watched && (!req.history || len(assets[i].Bars) > 0 || failure == nil)
	}
	if len(changed) > 0 {
		stream.minutesChanged(changed)
	}
	if count > 0 {
		if len(keys) == 1 && keys[0].index && partial && failure != nil {
			return assets, true, failure
		}
		return assets, partial, nil
	}
	if failure == nil {
		failure = fmt.Errorf("%s 暂无记录", keys[0].feed())
	}
	return assets, true, failure
}

func (k minuteKey) view(a *minuteDay, through string) (table, string) {
	a.once.Do(func() {
		raw := table{}
		for _, t := range slices.Sorted(maps.Keys(a.Bars)) {
			raw.Items = append(raw.Items, a.Bars[t].Row)
		}
		feed := k.feed()
		a.regular, a.regular.rawTimes = regularMinutes(feed, k.code, k.period, raw)
		// A prefix becomes mixed exactly at the first change of source.
		for _, r := range a.regular.Items {
			stamp := str(r[1])
			actual := cmp.Or(a.regular.rawTimes[stamp], stamp)
			label := feed
			if !a.Bars[actual[11:16]].Official {
				label = k.realtime() + "_daily"
			}
			if a.source == "" {
				a.source = label
			} else if a.source != label {
				a.mixedAt = stamp
				break
			}
		}
		if len(a.regular.Items) > 0 {
			step, _ := strconv.Atoi(k.period)
			a.regular.totals = minuteTotals(k.day, a.regular.Items, a.Anchors, step)
			minuteCalculations.Add(1)
		}
	})
	t := a.regular
	end := iso(k.day) + " " + through + ":00"
	n, _ := slices.BinarySearchFunc(t.Items, end, func(r []any, stamp string) int { return cmp.Compare(str(r[1]), stamp) })
	if n < len(t.Items) && t.Items[n][1] == end {
		n++
	}
	t.Items = t.Items[:n:n]
	source := a.source
	if n == 0 {
		source = ""
	} else if a.mixedAt != "" && end >= a.mixedAt {
		source = k.realtime() + "_daily + " + k.feed()
	}
	return t, source
}

func readMinuteDay(code, day, until string, current, index bool) (table, string, error) {
	k := minuteKey{code, day, "1", index}
	assets, _, e := readMinuteAssets([]minuteKey{k}, minuteRead{from: "09:00", through: until, current: current})
	if e != nil && (len(assets) == 0 || len(assets[0].Bars) == 0) {
		return table{}, "", e
	}
	t, source := k.view(assets[0], until)
	if len(t.Items) == 0 {
		return table{}, "", fmt.Errorf("%s 暂无记录", k.feed())
	}
	return t, source, e
}

// Exact cumulative anchors belong to this symbol, session and interval end.
// Never synthesize an anchor from a daily close or a quote arrival time.
func (k minuteKey) validAnchor(stamp string, a minuteAnchor) bool {
	return len(k.day) == 8 && validCode.MatchString(k.code) && k.period == "1" && len(stamp) == 19 &&
		stamp[:10] == iso(k.day) && closedSlot(stamp, 1) && a.Source != "" &&
		finite(a.Shares) && finite(a.Amount) && a.Shares >= 0 && a.Amount >= 0 && (a.Shares == 0) == (a.Amount == 0)
}

func (q *minutePoint) setAverage() {
	q.average = 0
	if !q.MissingAmount && !q.MissingVolume {
		q.average, _ = studies.TradeAverage(q.Amount, q.Shares)
	}
}

func minuteTotals(day string, items [][]any, anchors map[string]minuteAnchor, step int) map[string]minutePoint {
	out := make(map[string]minutePoint, len(items))
	if len(items) == 0 {
		return out
	}
	bars := make(map[string]minutePoint, len(items))
	last := ""
	for _, r := range items {
		t := str(r[1])
		if len(t) != 19 || t[:10] != iso(day) {
			continue
		}
		clock := t[11:16]
		bars[clock] = readMinutePoint(r)
		last = max(last, clock)
	}
	var q minutePoint
	for clock := range anchors {
		last = max(last, clock)
	}
	for _, clock := range sessionKeys(step, last) {
		b, ok := bars[clock]
		if !ok {
			q.gap()
		} else {
			q.accumulate(b)
		}
		if a, ok := anchors[clock]; ok && (q.MissingVolume || q.MissingAmount) {
			q.Amount, q.Shares = a.Amount, a.Shares
			q.MissingVolume, q.MissingAmount = false, false
		}
		if _, anchored := anchors[clock]; ok || anchored {
			q.Code = b.Code
			q.setAverage()
			out[clock] = q
		}
	}
	return out
}

// The existing maintenance tick retries only requested, unresolved intervals.
// Batch by session and period. A closed market sweep handles official revisions.
func repairMinutes() {
	type work struct {
		day, period string
		index       bool
		req         minuteRead
	}
	jobs := map[work][]minuteKey{}
	sizes := map[work]int{}
	minuteCache.Lock()
	if minuteCache.root == dir {
		for k, s := range minuteCache.slots {
			if s.busy != nil || !s.pending || now().Before(s.retry) {
				continue
			}
			r := s.request
			r.repair = true
			r.history = false
			key := work{k.day, k.period, k.index, r}
			if sizes[key] == 0 {
				if len(jobs) >= 4 {
					continue
				}
				sizes[key] = 1
				if r.batch {
					step, _ := strconv.Atoi(k.period)
					sizes[key] = batchSize(max(1, len(sessionKeys(step, r.through))))
				}
			}
			if len(jobs[key]) >= sizes[key] {
				continue
			}
			jobs[key] = append(jobs[key], k)
		}
	}
	minuteCache.Unlock()
	for j, keys := range jobs {
		readMinuteAssets(keys, j.req)
	}
}
