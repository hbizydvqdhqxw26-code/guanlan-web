package main

import (
	"cmp"
	"crypto/sha256"
	"fmt"
	"maps"
	"math"
	"slices"
	"strings"
	"time"

	studies "guanlanweb/studies"
)

// Histories are assembled privately, newest first. The current bar always
// comes from the selected observation, including replay and closing supplements.
type scanBar struct {
	day                                                  string
	open, high, low, close, prev, volume, amount, factor float64
	up, down                                             float64
}

func observationBar(r *securityRow) scanBar {
	return scanBar{r.date, r.Open, r.High, r.Low, r.Close, r.Prev, r.Vol, r.Amount, 0, scalar(r.extra["is_zt"]), scalar(r.extra["is_dt"])}
}
func (b scanBar) input() studies.BarInput {
	in := studies.BarInput{Date: iso(b.day), RawOpen: b.open, RawHigh: b.high, RawLow: b.low, RawClose: b.close,
		PrevClose: positiveField(b.prev), UnverifiedPrevClose: !(b.prev > 0), Volume: positiveField(b.volume), Amount: positiveField(b.amount), Turnover: math.NaN()}
	checkPrices(&in)
	return in
}

func (p scanPlan) series(w chartWindow, h []scanBar) (*studies.Series, bool) {
	c := chartSeries{bars: make([]studies.BarInput, len(h))}
	fac := map[string]float64{}
	for i, b := range h {
		c.bars[len(h)-1-i] = b.input()
		if b.factor != 0 {
			fac[b.day] = b.factor
		}
	}
	w.adjust = "none"
	if p.prices && len(h) > 1 {
		w.adjust = "qfq"
	}
	w.scaleDaily(&c, fac)
	ok := w.adjust == c.adjust
	if !ok {
		// Never substitute raw prices for an unavailable adjustment. Keep
		// unrelated volume, price-limit flags and the current raw trade usable.
		for i := range c.bars[:len(h)-1] {
			ratio := math.NaN()
			if base, v := fac[w.day], fac[h[len(h)-1-i].day]; base > 0 && v > 0 {
				ratio = v / base
			}
			scaleBar(&c.bars[i], ratio)
		}
	}
	s := studies.NewSeriesFromBars(w.code, c.bars)
	for i, b := range h {
		s.IsZT[len(h)-1-i], s.IsDT[len(h)-1-i] = b.up, b.down
	}
	return s, ok
}

const factorColumns = "ts_code,trade_date,adj_factor"

func marketFactors(day string) (table, error) {
	return memo("scan-factors:"+day, postTTL(day, time.Hour), func() (table, error) {
		v, e := ts("adj_factor", params{"trade_date": day}, factorColumns, ttl(day))
		return uniqueDayRows(v, day, 3), e
	})
}

type scanDay struct {
	day             string
	raw, bands, adj table
	err, aux        error
}

func (p scanPlan) marketDay(day string, current bool) scanDay {
	d := scanDay{day: day}
	if !current {
		d.raw, d.err = rawMarketDay(day)
		if d.err != nil {
			return d
		}
		if p.events {
			d.bands, d.aux = priceBands(day)
		}
	}
	if !current && len(d.bands.Items) == 0 && p.prices && slices.ContainsFunc(d.raw.Items, func(r []any) bool { return len(r) == 10 && num(r[5]) > 0 && !(num(r[6]) > 0) }) {
		d.bands, _ = priceBands(day)
	}
	if p.prices {
		var err error
		d.adj, err = marketFactors(day)
		if err != nil {
			d.aux = err
		}
	}
	return d
}

// Only resolve Beijing aliases if an old symbol actually appears in the input.
func (d scanDay) aliases() map[string]string {
	for _, t := range []table{d.raw, d.adj, d.bands} {
		for _, r := range t.Items {
			if len(r) == 0 || !strings.HasSuffix(str(r[0]), ".BJ") || strings.HasPrefix(str(r[0]), "92") {
				continue
			}
			aliases, _ := memo("scan-bse", time.Hour, func() (map[string]string, error) {
				raw, err := ts("bse_mapping", params{}, "o_code,n_code", 24*time.Hour)
				a := map[string]string{}
				for _, pair := range raw.Items {
					if len(pair) == 2 {
						a[str(pair[0])] = str(pair[1])
						a[str(pair[1])] = str(pair[0])
					}
				}
				return a, err
			})
			return aliases
		}
	}
	return nil
}

func (d scanDay) index(t table, wanted map[string]bool, aliases map[string]string, n int) map[string][]any {
	idx := map[string][]any{}
	for _, r := range t.Items {
		if len(r) != n || r[1] != d.day {
			continue
		}
		code := str(r[0])
		if !wanted[code] {
			code = aliases[code]
		}
		if !wanted[code] {
			continue
		}
		if _, dup := idx[code]; dup {
			idx[code] = nil
		} else {
			idx[code] = r
		}
	}
	return idx
}

func (p scanPlan) appendDay(d scanDay, h map[string][]scanBar, wanted map[string]bool, current bool) {
	aliases := d.aliases()
	adj := d.index(d.adj, wanted, aliases, 3)
	raw := d.index(d.raw, wanted, aliases, 10)
	bands := d.index(d.bands, wanted, aliases, 5)
	var u *universe
	checked := false
	for c := range wanted {
		factor := 0.
		if a := adj[c]; a != nil {
			factor = positiveField(a[2])
		}
		if current {
			h[c][0].factor = factor
			continue
		}
		v := raw[c]
		b := scanBar{day: d.day, factor: factor, up: math.NaN(), down: math.NaN()}
		if v == nil || v[8] == 0.0 && v[9] == 0.0 {
			if !checked {
				u, _ = identities(d.day)
				checked = true
			}
			if u != nil && (u.suspended[c] || u.oldSuspended[aliases[c]] || u.suspended[aliases[c]]) {
				continue
			}
			// An unexplained hole occupies its slot, unlike a confirmed suspension.
		} else {
			b = dailyScanBar(v)
			b.factor = factor
			if pair := bands[c]; pair != nil {
				b.bindLimit(pair)
			}
		}
		h[c] = append(h[c], b)
	}
}

func (b *scanBar) bindLimit(pair []any) {
	up, down := limitPrices(pair)
	e := (quote{Close: b.close, High: b.high}).events(up, down, unbounded(pair))
	b.up, b.down = scalar(e.upper), scalar(e.lower)
	if !(b.prev > 0) {
		b.prev = num(pair[2])
	}
}

func dailyScanBar(v []any) scanBar {
	b := rawChartBar(v, false)
	return scanBar{str(v[1]), b.RawOpen, b.RawHigh, b.RawLow, b.RawClose, b.PrevClose, b.Volume, b.Amount, 0, math.NaN(), math.NaN()}
}

func (p scanPlan) needsEarlier(h []scanBar) bool {
	if p.full || len(h) < p.bars {
		return true
	}
	if p.streak {
		for _, b := range h {
			if !(b.close > b.prev && b.prev > 0) {
				return false
			}
		}
		return true
	}
	return false
}

// Reuse the chart's raw ranges for a small recursive study. No chart, minute,
// realtime or daily_basic endpoint is called. Large sets use market dates.
func (p scanPlan) prefix(w chartWindow, head scanBar) ([]scanBar, error) {
	q := params{"ts_code": w.code, "start_date": firstHistoryDay(w.day), "end_date": w.anchor}
	raw, e := chartTable("daily", q, dailyFields, w.anchor)
	if e != nil {
		return nil, e
	}
	fac := map[string]float64{}
	if p.prices {
		q["end_date"] = w.day
		adj, err := chartTable("adj_factor", q, factorColumns, w.day)
		if err != nil {
			// Price adjustment may fail independently of raw volume.
			adj = table{}
		}
		for _, r := range adj.Items {
			if r[0] != w.code || str(r[1]) > w.day {
				continue
			}
			d := str(r[1])
			if _, dup := fac[d]; dup {
				fac[d] = math.NaN()
			} else {
				fac[d] = positiveField(r[2])
			}
		}
	}
	head.factor = fac[w.day]
	h := []scanBar{head}
	for _, r := range raw.Items {
		if r[0] != w.code || str(r[1]) >= w.day || str(r[1]) < q["start_date"] || r[8] == 0.0 && r[9] == 0.0 {
			continue
		}
		b := dailyScanBar(r)
		b.factor = fac[b.day]
		h = append(h, b)
	}
	slices.SortFunc(h, func(a, b scanBar) int { return cmp.Compare(b.day, a.day) })
	for i := 1; i < len(h); i++ {
		if h[i].day == h[i-1].day {
			return nil, fmt.Errorf("%s 日线重复", w.code)
		}
	}
	return h, nil
}

func scanDates(dates []string, w chartWindow, older bool) ([]string, error) {
	i := slices.Index(dates, w.day)
	if i < 0 {
		return nil, fmt.Errorf("交易日历缺少观察日")
	}
	days := dates[i:]
	start := firstHistoryDay(w.day)
	if !older || days[len(days)-1] <= start {
		return days, nil
	}
	v, err := ts("trade_cal", params{"exchange": "SSE", "is_open": "1", "start_date": start, "end_date": shift(days[len(days)-1], -1)}, "cal_date", 0)
	if err != nil {
		return nil, err
	}
	days = slices.Clone(days)
	for _, r := range v.Items {
		if d := str(r[0]); len(d) == 8 && d >= start && d < w.day {
			days = append(days, d)
		}
	}
	slices.Sort(days)
	slices.Reverse(days)
	return slices.Compact(days), nil
}

func (p scanPlan) load(dates []string, w chartWindow, rows []*securityRow, incomplete map[string]bool) (map[string][]scanBar, error) {
	h := make(map[string][]scanBar, len(rows))
	var warning error
	for _, r := range rows {
		h[r.Code] = make([]scanBar, 1, max(1, min(251, p.bars)))
		h[r.Code][0] = observationBar(r)
	}
	if p.bars <= 1 && !p.full {
		return h, nil
	}
	if p.full && len(rows) <= 12 && p.eventBars <= 500 && !slices.ContainsFunc(rows, func(r *securityRow) bool { return strings.HasSuffix(r.Code, ".BJ") }) {
		for _, r := range rows {
			if r.Close <= 0 {
				continue
			}
			w.code = r.Code
			v, err := p.prefix(w, h[r.Code][0])
			if err != nil {
				incomplete[r.Code] = true
				warning = err
				continue
			}
			h[r.Code] = v
		}
		// Limit events have their own finite dependency even alongside a
		// deep recursive price study. Resolve each required date only once.
		targets := map[string]map[string]*scanBar{}
		for c, bars := range h {
			for i := 1; i < min(len(bars), p.eventBars); i++ {
				d := bars[i].day
				if targets[d] == nil {
					targets[d] = map[string]*scanBar{}
				}
				targets[d][c] = &bars[i]
			}
		}
		for day, m := range targets {
			t, e := priceBands(day)
			if e != nil {
				warning = e
				continue
			}
			for _, pair := range t.Items {
				if b := m[str(pair[0])]; b != nil {
					b.bindLimit(pair)
				}
			}
		}
		return h, warning
	}
	needsOlder := p.full || len(dates)-slices.Index(dates, w.day) < p.bars
	if needsOlder && len(dates) > 0 {
		needsOlder = slices.ContainsFunc(rows, func(r *securityRow) bool { return r.listed < dates[len(dates)-1] })
	}
	days, err := scanDates(dates, w, needsOlder)
	if err != nil {
		for c := range h {
			incomplete[c] = true
		}
		return h, err
	}
	start := firstHistoryDay(w.day)
	for i := 0; i < len(days) && days[i] >= start; {
		wanted := map[string]bool{}
		for _, r := range rows {
			if r.Close > 0 && days[i] >= r.listed && p.needsEarlier(h[r.Code]) {
				wanted[r.Code] = true
			}
		}
		if len(wanted) == 0 {
			break
		}
		if i > 0 && len(rows) > 12 && len(wanted) <= 12 && !p.full {
			for _, r := range rows {
				if wanted[r.Code] {
					tail, e := p.tail(r, days[i:], h[r.Code])
					h[r.Code] = tail
					if e != nil {
						warning = e
						incomplete[r.Code] = true
					}
				}
			}
			break
		}
		n := min(4, len(days)-i)
		if !p.full {
			n = min(n, max(1, p.bars-i))
		}
		batch := make([]scanDay, n)
		plan := p
		plan.events = false
		for c := range wanted {
			if len(h[c]) < p.eventBars {
				plan.events = true
				break
			}
		}
		work := make([]func(), n)
		for j := range n {
			work[j] = func() {
				if i+j != 0 || p.prices {
					batch[j] = plan.marketDay(days[i+j], i+j == 0)
				}
			}
		}
		parallel(work...)
		for _, d := range batch {
			if d.err != nil {
				for c := range wanted {
					incomplete[c] = true
				}
				return h, d.err
			}
			if d.aux != nil {
				warning = d.aux
			}
			if d.day == "" || d.day < start {
				continue
			}
			for _, r := range rows {
				if d.day < r.listed || !p.needsEarlier(h[r.Code]) {
					delete(wanted, r.Code)
				}
			}
			p.appendDay(d, h, wanted, d.day == w.day)
		}
		i += n
	}
	return h, warning
}

func (s tableRequest) history(dates []string, point *deskObservation, rows []*securityRow, out obj) {
	if len(rows) == 0 {
		return
	}
	w := chartWindow{day: point.date, anchor: point.anchor, previous: previousDay(dates, point.date)}
	book, loadErr := openHistory()
	if loadErr != nil {
		out["historyError"] = loadErr.Error()
		return
	}
	book = book.withSessions(dates, w.day)
	prepared := book.covered(w.anchor) && dateID(w.previous) <= book.last() && (s.plan.full || s.plan.bars > 1)
	computed := false
	evaluate := func() (scanResult, error) {
		computed = true
		if prepared {
			var warning error
			book, warning = s.plan.complete(book, w, rows)
			book = book.withSessions(dates, w.day)
			q, e := newScanInputs(book, w, s.plan)
			result, warn := q.run(s, rows)
			if warn != nil {
				return result, warn
			}
			if e != nil {
				return result, e
			}
			return result, warning
		}
		incomplete := map[string]bool{}
		fallback := s.plan
		if fallback.full && (len(rows) > 12 || slices.ContainsFunc(rows, func(r *securityRow) bool { return strings.HasSuffix(r.Code, ".BJ") }) || fallback.eventBars > 500) {
			// A scan is not a market bootstrap. Keep unrelated finite cells usable.
			fallback.full = false
			fallback.bars = max(1, fallback.finiteBars)
			fallback.eventBars = fallback.finiteEvents
			for _, r := range rows {
				incomplete[r.Code] = true
			}
			fallback.events = fallback.eventBars > 0
		}
		h, err := fallback.load(dates, w, rows, incomplete)
		if err == nil && s.plan.full && !fallback.full {
			err = fmt.Errorf("递推历史尚未覆盖至 %s，请用 history-data prepare 或 fill 补齐", w.previous)
		}
		result := scanResult{cells: make(map[string]obj, len(rows))}
		for _, r := range rows {
			w.code, w.tick = r.Code, r.quote
			series, ok := s.plan.series(w, h[r.Code])
			if !ok {
				result.missing++
			}
			copyRow := *r
			copyRow.extra = maps.Clone(r.extra)
			s.evaluateInputs(&copyRow, series, ok, !incomplete[r.Code])
			for k := range r.extra {
				delete(copyRow.extra, k)
			}
			result.cells[r.Code] = copyRow.extra
		}
		return result, err
	}
	var data scanResult
	var err error
	if s.custom || point.stats["sampleOnly"] == true || point.anchor == point.date && w.day == today() {
		data, err = evaluate()
	} else {
		codes := make([]string, len(rows))
		for i, r := range rows {
			codes[i] = r.Code
		}
		slices.Sort(codes)
		var ids []string
		for _, id := range scanFields {
			if s.needs(id) {
				ids = append(ids, id)
			}
		}
		var fx []tableFormula
		for _, f := range s.formulas {
			if s.needs(f.ID) {
				fx = append(fx, f)
			}
		}
		key := fmt.Sprintf("scan:%s:%x", w.day, sha256.Sum256(toJSON([]any{book.key(), w.day, w.anchor, point.until, point.at, codes, ids, fx})))
		data, err = memo(key, postTTL(w.day, 10*time.Minute), evaluate)
	}
	for _, r := range rows {
		maps.Copy(r.extra, data.cells[r.Code])
	}
	if err != nil {
		out["historyError"] = err.Error()
	}
	out["history"] = obj{"period": "101", "adjust": "qfq", "forming": point.anchor != point.date, "recursive": s.plan.full, "factorMissing": data.missing}
	if prepared {
		info := out["history"].(obj)
		info["marketStart"], info["boundary"], info["bars"] = book.marketStart, "以上市日及该证券已验证覆盖起点中较晚者为准，递推使用全部已取得前缀", data.bars
		if computed {
			info["preparation"] = data.actions
		} else {
			info["resultHit"] = true
		}
	}
}

// Once only a handful of candidates still need bars, do not request market
// cross-sections to get past one halt. Keep calendar slots for unexplained
// absences, including when the range happens to return no trades.
func (p scanPlan) tail(r *securityRow, days []string, h []scanBar) ([]scanBar, error) {
	for len(days) > 0 && days[0] >= r.listed && p.needsEarlier(h) {
		n := min(len(days), max(16, p.bars-len(h)))
		for n > 0 && days[n-1] < r.listed {
			n--
		}
		if n == 0 {
			break
		}
		a := params{"ts_code": r.Code, "start_date": days[n-1], "end_date": days[0]}
		m := map[string]dailyPoint{}
		read := func(api string) error {
			t, e := chartTable(api, a, historyFields[api], days[0])
			if e != nil && !strings.Contains(e.Error(), "暂无记录") {
				return e
			}
			for _, row := range t.Items {
				if row[0] != r.Code {
					continue
				}
				d := str(row[1])
				v, ok := m[d]
				if !ok {
					v = emptyPoint(dateID(d))
				}
				v.merge(pointFromRow(api, row))
				m[d] = v
			}
			return nil
		}
		if e := read("daily"); e != nil {
			return h, e
		}
		if len(m) < n {
			if e := read("suspend_d"); e != nil {
				return h, e
			}
		}
		if p.prices {
			if e := read("adj_factor"); e != nil {
				return h, e
			}
		}
		for _, day := range days[:n] {
			if !p.needsEarlier(h) {
				break
			}
			v, ok := m[day]
			if !ok {
				v = emptyPoint(dateID(day))
			}
			if v.suspended() {
				continue
			}
			x := v.V
			b := scanBar{day, x[histOpen], x[histHigh], x[histLow], x[histClose], x[histPrev], x[histVolume], x[histAmount], x[histFactor], math.NaN(), math.NaN()}
			if len(h) < p.eventBars {
				t, _ := priceBands(day)
				for _, pair := range t.Items {
					if pair[0] == r.Code {
						b.bindLimit(pair)
						break
					}
				}
			}
			h = append(h, b)
		}
		days = days[n:]
	}
	return h, nil
}
