package main

import (
	"fmt"
	studies "guanlanweb/studies"
	"hash/maphash"
	"maps"
	"math"
	"slices"
	"strings"
	"sync"
	"time"
	"weak"
)

// Fixed start of the verified market import. A longer verified symbol range
// takes precedence. Never move this boundary with the visible chart or date.
const historyStart = "20040628"

func firstHistoryDay(day string) string {
	if day < historyStart {
		return "19901219"
	}
	return historyStart
}

func (b *historyBook) start(code string, listed uint32) uint32 {
	first := b.marketStart
	for _, part := range b.files {
		if blocks := part.ByCode[code]; len(blocks) > 0 && (first == 0 || blocks[0].First < first) {
			first = blocks[0].First
		}
	}
	return max(first, listed)
}

// An unexplained hole is a position, not a suspension. A finite window
// expands only for this symbol when confirmed halts consumed calendar slots.
func (b *historyBook) prefix(code string, from, end uint32, want int) ([]dailyPoint, error) {
	cal := b.index.Calendar
	i, _ := slices.BinarySearch(cal, from)
	j, _ := slices.BinarySearch(cal, end+1)
	if j <= i {
		return nil, nil
	}
	start := i
	if want > 0 {
		start = max(i, j-want)
	}
	for {
		pts, e := b.points(code, cal[start], end)
		if e != nil {
			return nil, e
		}
		var out []dailyPoint
		if len(pts) == j-start {
			out = pts[:0]
		} else {
			out = make([]dailyPoint, 0, j-start)
		}
		k := 0
		for _, day := range cal[start:j] {
			if k < len(pts) && pts[k].Day == day {
				p := pts[k]
				k++
				if !p.suspended() {
					out = append(out, p)
				}
			} else {
				out = append(out, emptyPoint(day))
			}
		}
		if want <= 0 {
			return out, nil
		}
		if start == i || len(out) >= want {
			return out[max(0, len(out)-want):], nil
		}
		start = max(i, start-max(want-len(out), 16))
	}
}

func (b *historyBook) bar(p dailyPoint) studies.BarInput {
	v := p.V
	in := studies.BarInput{Date: b.isoDates[p.Day], RawOpen: v[histOpen], RawHigh: v[histHigh], RawLow: v[histLow], RawClose: v[histClose],
		PrevClose: v[histPrev], UnverifiedPrevClose: !(v[histPrev] > 0), Volume: v[histVolume], Amount: v[histAmount], Turnover: v[histTurn]}
	if in.UnverifiedPrevClose {
		in.PrevClose = math.NaN()
	} else if p.Flags&fromBand != 0 {
		in.ReferenceSource = "stk_limit.pre_close"
	} else {
		in.ReferenceSource = "daily.pre_close"
	}
	checkPrices(&in)
	return in
}

func (b *historyBook) matches(code string, through uint32, older *historyBook) bool {
	if older == b {
		return true
	}
	if older == nil || older.root != b.root || len(older.files) > len(b.files) {
		return false
	}
	for i, part := range b.files {
		if i < len(older.files) {
			if part.File != older.files[i].File {
				return false
			}
			continue
		}
		if blocks := part.ByCode[code]; len(blocks) > 0 && blocks[0].First <= through {
			return false
		}
	}
	n, _ := slices.BinarySearch(b.index.Calendar, through+1)
	m, _ := slices.BinarySearch(older.index.Calendar, through+1)
	return n == m && slices.Equal(b.index.Calendar[:n], older.index.Calendar[:m])
}

type scanPrefix struct {
	mu                   sync.Mutex
	book                 weak.Pointer[historyBook]
	code                 string
	buffer               *studies.BarBuffer
	base                 float64
	start, through       uint32
	checked              uint32 // fields verified through this prefix, never inferred from numeric output
	length, missing, gap int
	adjusted             bool
}

// Keep the generic full-series fallback bounded. An untouched security
// cannot pin a retired book (including its decoded blocks and file handles).
var scanPrefixes [128]scanPrefix
var prefixSeed = maphash.MakeSeed()

type scanInputs struct {
	local   bool // background selection must not continually retry history backfill
	book    *historyBook
	end     uint32
	factors map[string]float64
	bands   sync.Map
}

func newScanInputs(b *historyBook, w chartWindow, plan scanPlan) (*scanInputs, error) {
	q := &scanInputs{book: b, end: dateID(w.previous)}
	if !plan.prices {
		return q, nil
	}
	// Only the pre-open factor may be consulted for a developing day.
	if dateID(w.day) <= b.last() {
		return q, nil
	}
	t, e := marketFactors(w.day)
	q.factors = map[string]float64{}
	for _, r := range t.Items {
		q.factors[identifier(b.index.Aliases, str(r[0]))] = positiveField(r[2])
	}
	return q, e
}
func (b *historyBook) codeBands(code string) map[string][]any {
	if b.limits == nil {
		return nil
	}
	sources := b.limits()[code]
	if len(sources) == 0 {
		return nil
	}
	rows, _ := memo("history-limits:"+b.key()+code, time.Hour, func() (map[string][]any, error) {
		byDay := map[string][]any{}
		for _, src := range sources {
			t, e := src.load()
			if e != nil {
				continue
			}
			for _, row := range t.Items {
				d := str(row[1])
				if old, ok := byDay[d]; !ok || src.Revision {
					byDay[d] = row
				} else if old == nil || old[3] != row[3] || old[4] != row[4] {
					byDay[d] = nil
				}
			}
		}
		return byDay, nil
	})
	return rows
}
func (q *scanInputs) bind(code string, s *studies.Series, n int) error {
	ranges := q.book.codeBands(code)
	var warning error
	for i := max(0, s.Len()-n); i < s.Len()-1; i++ {
		day := strings.ReplaceAll(s.Dates[i], "-", "")
		pair := ranges[day]
		if pair == nil {
			value, ok := q.bands.Load(day)
			if !ok {
				idx, e := memo("history-bands:"+day+q.book.key(), postTTL(day, time.Hour), func() (map[string][]any, error) {
					t, e := priceBands(day)
					m := map[string][]any{}
					for _, r := range t.Items {
						m[identifier(q.book.index.Aliases, str(r[0]))] = r
					}
					return m, e
				})
				if e != nil {
					warning = e
				}
				q.bands.Store(day, idx)
				value = idx
			}
			pair = value.(map[string][]any)[code]
		}
		s.IsZT[i], s.IsDT[i] = math.NaN(), math.NaN()
		if pair != nil {
			high, close := s.RawPrices(i)
			v := scanBar{high: high, close: close}
			v.bindLimit(pair)
			s.IsZT[i], s.IsDT[i] = v.up, v.down
		}
	}
	return warning
}

func (q *scanInputs) evaluate(s tableRequest, r *securityRow, gaps historyGaps) (int, int, string, error) {
	b := q.book
	p := s.plan
	code := identifier(b.index.Aliases, r.Code)
	start := b.start(code, dateID(r.listed))
	head := observationBar(r)
	var slot *dailyMACD
	if len(p.macd) > 0 {
		v, _ := dailyStates.LoadOrStore(code, &dailyMACD{})
		slot = v.(*dailyMACD)
		slot.mu.Lock()
		if q.end < slot.through {
			// A lookback must not rewind the most recent completed prefix,
			// even briefly while a live scan is waiting for this security.
			slot.mu.Unlock()
			slot = &dailyMACD{}
		} else {
			defer slot.mu.Unlock()
		}
	}
	base := 1.
	mask := p.columns
	if p.prices {
		mask |= 1 << histFactor
		if q.factors != nil {
			base = q.factors[code]
		} else {
			var pts []dailyPoint
			var e error
			if slot != nil && slot.factorVersion == b.key() && slot.factorDay == r.date {
				pts = slot.factor
			} else {
				pts, e = b.points(code, dateID(r.date), dateID(r.date))
				if slot != nil && e == nil {
					slot.factorVersion, slot.factorDay, slot.factor = b.key(), r.date, pts
				}
			}
			if e != nil {
				return 0, 0, "", e
			}
			if gaps != nil && r.Close > 0 {
				factor := emptyPoint(dateID(r.date))
				if len(pts) > 0 {
					factor = pts[0]
				}
				gaps.check(code, factor, 1<<histFactor)
			}
			base = 0
			if len(pts) > 0 && (!math.IsNaN(pts[0].V[histFactor]) || pts[0].Flags&(1<<histFactor) != 0) {
				base = pts[0].V[histFactor]
			}
		}
		if base == 0 && !r.FirstDay && (head.prev > 0 || !(head.close > 0)) {
			prev, e := b.points(code, q.end, q.end)
			if e != nil {
				return 0, 0, "", e
			}
			if len(prev) > 0 && (prev[0].V[histClose] == head.prev || !(head.close > 0)) {
				base = prev[0].V[histFactor]
			}
		}
	}
	if slot != nil {
		return slot.evaluate(q, s, r, code, start, head, base, mask, gaps)
	}
	full := p.full
	var state scanPrefix
	cache := &state
	if full && r.Close > 0 && (!p.prices || base > 0) {
		cache = &scanPrefixes[maphash.String(prefixSeed, code)%uint64(len(scanPrefixes))]
		cache.mu.Lock()
		defer cache.mu.Unlock()
	}
	reusable := cache.code == code && cache.buffer != nil && cache.adjusted == p.prices && cache.base == base && cache.start == start && cache.through <= q.end && b.matches(code, cache.through, cache.book.Value())
	// Check the same points that feed the formulas. A different formula may
	// need columns an earlier scan never checked, even on an unchanged book.
	if gaps != nil && mask&^cache.checked != 0 {
		reusable = false
	}
	action := "reused"
	if !reusable || cache.through < q.end {
		from := start
		if reusable {
			from = cache.through + 1
		}
		want := 0
		if !full {
			want = max(1, p.bars-1)
		}
		var pts []dailyPoint
		{
			var e error
			for {
				pts, e = b.prefix(code, from, q.end, want)
				if e != nil {
					return 0, 0, "", e
				}
				if full || !p.streak || len(pts) < want || !(head.close > head.prev && head.prev > 0) || slices.ContainsFunc(pts, func(v dailyPoint) bool {
					return !(v.V[histClose] > v.V[histPrev] && v.V[histPrev] > 0)
				}) {
					break
				}
				want *= 2
			}
		}
		if gaps != nil {
			for _, pt := range pts {
				gaps.check(code, pt, mask)
			}
			if len(gaps) > 0 {
				return 0, 0, "", nil
			}
		}
		cache.checked = 0
		if gaps != nil {
			cache.checked = mask
		}
		if !reusable {
			slack := 1
			if full {
				slack = 32
			}
			cache.buffer = studies.NewBarBuffer(code, len(pts)+slack)
			cache.length, cache.missing, cache.gap = 0, 0, 0
			action = "built"
		} else {
			cache.buffer.Reserve(cache.length + len(pts) + 1)
			action = "extended"
		}
		for _, pt := range pts {
			in := b.bar(pt)
			ratio := 1.
			if p.prices {
				if pt.V[histFactor] > 0 && base > 0 {
					ratio = pt.V[histFactor] / base
				} else {
					ratio = math.NaN()
					if cache.missing == 0 {
						cache.gap = cache.length + 1
					}
					cache.missing++
				}
			}
			scaleBar(&in, ratio)
			cache.buffer.Put(cache.length, in)
			cache.length++
		}
		cache.adjusted = p.prices
		cache.base, cache.start, cache.through = base, start, q.end
	}
	if len(gaps) > 0 {
		return 0, 0, "", nil
	}
	cache.code, cache.book = code, weak.Make(b)
	current := head.input()
	scaleBar(&current, 1)
	cache.buffer.Put(cache.length, current)
	view := cache.buffer.View(cache.length + 1)
	view.AdjustmentGap = cache.gap
	view.IsZT[cache.length], view.IsDT[cache.length] = head.up, head.down
	var err error
	if p.events {
		err = q.bind(code, view, p.eventBars)
	}
	s.evaluate(r, view, cache.missing == 0)
	return cache.length + 1, cache.missing, action, err
}

type scanResult struct {
	cells         map[string]obj
	missing, bars int
	actions       map[string]int
}

func (q *scanInputs) run(s tableRequest, rows []*securityRow, dates []string) (scanResult, error) {
	result := scanResult{cells: make(map[string]obj, len(rows)), actions: map[string]int{}}
	var warning error
	// Collect only rows needing a repair. Keep the shared fetch budget and
	// avoid retaining an entire market of daily points between passes.
	gaps := historyGaps{}
	if q.local {
		gaps = nil
	}
	var pending []*securityRow
	pass := func(rows []*securityRow) {
		var mu sync.Mutex
		jobs := make(chan *securityRow)
		var wg sync.WaitGroup
		for range min(6, len(rows)) {
			wg.Go(func() {
				for r := range jobs {
					copyRow := *r
					copyRow.extra = maps.Clone(r.extra)
					var need historyGaps
					if gaps != nil {
						need = historyGaps{}
					}
					n, missing, action, e := q.evaluate(s, &copyRow, need)
					for k := range r.extra {
						delete(copyRow.extra, k)
					}
					mu.Lock()
					if len(need) > 0 && e == nil {
						for k, days := range need {
							gaps[k] = append(gaps[k], days...)
						}
						pending = append(pending, r)
						mu.Unlock()
						continue
					}
					if e != nil {
						warning = fmt.Errorf("%s 历史输入: %w", r.Code, e)
					}
					result.cells[r.Code] = copyRow.extra
					result.bars += n
					if missing > 0 {
						result.missing++
					}
					result.actions[action]++
					mu.Unlock()
				}
			})
		}
		for _, r := range rows {
			jobs <- r
		}
		close(jobs)
		wg.Wait()
	}
	pass(rows)
	if len(pending) > 0 {
		fresh, err := gaps.fill(q.book)
		if err != nil {
			warning = err
		}
		if fresh != q.book {
			q.book = fresh.withSessions(dates, pending[0].date)
		}
		gaps = nil
		pass(pending)
	}
	return result, warning
}

func (b *historyBook) last() uint32 { return b.index.Calendar[len(b.index.Calendar)-1] }

// A symbol import can omit an entire session. Project the already
// available exchange calendar onto this observation, keeping the published
// book immutable. A missing tail must not restart the entire history fetch.
func (b *historyBook) withSessions(dates []string, through string) *historyBook {
	if b == nil || len(dates) == 0 {
		return b
	}
	cutoff := min(through, shift(today(), -1))
	first := b.index.Calendar[0]
	var missing []uint32
	for _, day := range dates {
		if day > cutoff {
			continue
		}
		id := dateID(day)
		if id < first {
			continue
		}
		if _, ok := b.dates[id]; !ok {
			missing = append(missing, id)
		}
	}
	if len(missing) == 0 {
		return b
	}
	view := *b
	view.index.Calendar = slices.Concat(b.index.Calendar, missing)
	slices.Sort(view.index.Calendar)
	view.index.Calendar = slices.Compact(view.index.Calendar)
	view.isoDates = maps.Clone(b.isoDates)
	for _, id := range missing {
		view.isoDates[id] = iso(dateKey(id))
	}
	return &view
}

// Both consumers use exactly the same calendar gaps, confirmed halts and
// unadjusted inputs. Only a forming candle is specific to the observation.
func (c chartWindow) indexedBars(out *chartSeries, b *historyBook) (map[string]float64, int, error) {
	code := identifier(b.index.Aliases, c.code)
	var listed uint32
	if u, e := identities(c.day); e == nil {
		out.listed = u.listDates[code]
		listed = dateID(out.listed)
	} else {
		out.note += "上市日期未核对，按已取得的证券历史起点读取。"
	}
	from := b.start(code, listed)
	if from == 0 || from > dateID(c.day) {
		return nil, 0, nil
	}
	pts, e := b.prefix(code, from, dateID(c.anchor), 0)
	if e != nil {
		return nil, 0, e
	}
	mask := uint32(priceColumns | 1<<histVolume | 1<<histAmount | 1<<histPrev)
	if c.period == "101" {
		mask |= 1 << histTurn
	}
	if c.adjust != "none" {
		mask |= 1 << histFactor
	}
	gaps := historyGaps{}
	for _, pt := range pts {
		gaps.check(code, pt, mask)
	}
	if len(gaps) > 0 {
		fresh, err := gaps.fill(b)
		if err != nil {
			out.note += "历史部分字段待补。"
		}
		if fresh != b {
			b = fresh.withSessions(c.sessions, c.anchor)
			pts, e = b.prefix(code, from, dateID(c.anchor), 0)
			if e != nil {
				return nil, 0, e
			}
		}
	}
	fac := map[string]float64{}
	out.note += fmt.Sprintf("日线起点 %s，递推不随显示范围移动。", iso(dateKey(from)))
	out.bars = make([]studies.BarInput, 0, len(pts)+1)
	missing := 0
	for _, pt := range pts {
		day := b.date(pt.Day)
		in := b.bar(pt)
		if math.IsNaN(in.Turnover) {
			missing++
		}
		if !math.IsNaN(pt.V[histFactor]) || pt.Flags&(1<<histFactor) != 0 {
			fac[day] = pt.V[histFactor]
		}
		out.bars = append(out.bars, in)
	}
	if c.anchor == c.day && (dateID(c.day) > b.last() || c.day == today()) {
		if r := dailyRecord(c.day, c.code); r != nil {
			bar := rawChartBar(r, false)
			if i := len(out.bars) - 1; i >= 0 && out.bars[i].Date == bar.Date {
				bar.Turnover = out.bars[i].Turnover
				out.bars[i] = bar
			} else {
				out.bars = append(out.bars, bar)
				missing++
			}
		}
	}
	if c.adjust != "none" && (c.anchor != c.day || dateID(c.day) > b.last()) {
		existing, err := b.points(code, dateID(c.day), dateID(c.day))
		if err != nil {
			return nil, 0, err
		}
		if len(existing) > 0 && existing[0].V[histFactor] > 0 {
			fac[c.day] = existing[0].V[histFactor]
		} else {
			adj, _ := marketFactors(c.day)
			for _, r := range adj.Items {
				if identifier(b.index.Aliases, str(r[0])) == code {
					fac[c.day] = positiveField(r[2])
					break
				}
			}
		}
	}
	return fac, missing, nil
}
