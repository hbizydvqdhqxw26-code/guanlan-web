package main

import (
	"fmt"
	studies "guanlanweb/studies"
	"maps"
	"slices"
	"strings"
	"sync/atomic"
	"time"
)

var sectionBuilds atomic.Int64

func (p *deskObservation) live() bool { return p.anchor != p.date && !p.replay }

// Only references to immutable source data and query-local indexes. In particular,
// historical names must never be taken from dailyQuote's current directory.
type tableFacts struct {
	*deskObservation
	u            *universe
	byCode       map[string]*securityRow
	last         map[string]quote
	supplemented int
	historical   bool
	names        map[string]string
	withoutTrade map[string][]any
	shares       map[string]equity
	st           map[string]bool
	stUnknown    bool
	limits       map[string][2]float64
	free         map[string]bool
	refs         map[string]float64
	pace         volumePace
}

// Select the observation before looking up this immutable cross-section.
// Subsets, ranking keys and requested columns do not create another version.
func (p *deskObservation) section() (tableFacts, error) {
	key := fmt.Sprintf("desk|section|%s|%s|%s|%s|%s|%p", dir, p.date, p.anchor, p.until, p.at+"|"+p.received, p.identity)
	return memo(key, postTTL(p.date, 30*time.Second), func() (tableFacts, error) {
		u := p.identity
		if u == nil || u.listed == nil {
			var err error
			u, err = identities(p.date)
			if err != nil && len(p.rows) == 0 {
				return tableFacts{}, err
			}
			if u == nil || u.listed == nil {
				u = &universe{day: p.date, listed: map[string]bool{}, suspensionUnknown: true, directoryIncomplete: true}
				for _, q := range p.rows {
					u.listed[q.Code] = true
				}
				for code := range p.carried {
					u.listed[code] = true
				}
			}
			if !p.live() {
				bands, _ := priceBands(p.date)
				u = u.withBands(bands)
			}
		}
		t := tableFacts{deskObservation: p, u: u, byCode: make(map[string]*securityRow, len(u.listed)),
			last: maps.Clone(p.carried), st: p.st, stUnknown: p.stPartial || p.st == nil, shares: p.shares, limits: p.limits, free: p.free, historical: p.replay || p.date != today()}
		if cv, ok := p.stats["coverage"].(coverage); ok {
			t.refs = cv.untradedRefs
		} else if p.live() {
			t.refs = p.coverage.untradedRefs
		} else if !p.replay && p.stats["error"] != nil {
			_, cv, _ := u.observeDaily()
			t.refs = cv.untradedRefs
		}
		for i := range p.rows {
			q := &p.rows[i]
			if p.anchor == p.date && q.stamp != "" {
				t.supplemented++
			}
			if q.retained {
				if t.last == nil {
					t.last = map[string]quote{}
				}
				t.last[q.Code] = *q
				continue
			}
			t.byCode[q.Code] = &securityRow{quote: *q}
		}
		for c := range u.listed {
			t.byCode[c] = t.base(c)
		}
		sectionBuilds.Add(1)
		return t, nil
	})
}

// Optional evidence is resolved for the requested scope only. Query-specific
// values and formulas always go on private copies.
func (t tableFacts) selectRows(dates, scope []string, spec tableRequest, search string, out obj) []*securityRow {
	p := t.deskObservation
	supplements := t.supplemented
	if supplements > 0 {
		out["supplemented"], out["sampleOnly"] = true, true
		out["mixed"] = supplements < len(p.rows)
	}
	if p.live() && p.coverage.Listed > 0 {
		out["coverage"], out["sampleOnly"] = p.coverage, p.coverage.err() != nil
	}
	if t.limits == nil && (spec.anyOf("limit_up", "limit_down", "limit_up_dist_pct", "is_zt", "is_dt", "opened", "touched") || spec.plan.events) {
		bands := t.u.bands
		if len(bands.Items) == 0 && !p.live() {
			bands, _ = priceBands(p.date)
		}
		t.limits, t.free = dailyLimits(p.date, bands)
	}
	if !p.live() && len(scope) > 0 {
		if t.historical && (spec.needs("name") || search != "") {
			t.names = priorNames(p.anchor)
		}
		if spec.needs("is_st") {
			var err error
			t.st, err = stockST(p.date)
			t.stUnknown = err != nil || t.st == nil
		}
		needCapital := spec.needs("float_shares") || spec.needs("total_shares")
		wantFloat, wantTotal, wantTurn := spec.needs("float_mv"), spec.needs("total_mv"), spec.needs("turnover")
		missingTrade := false
		for _, code := range scope {
			q := t.byCode[code]
			if q == nil || q.Close <= 0 {
				missingTrade = true
			} else if wantFloat && q.Cap == nil || wantTotal && q.TotalCap == nil || wantTurn && q.Turn == nil && q.Shares > 0 {
				needCapital = true
			}
		}
		if !p.replay && missingTrade && (spec.needs("pe_ttm") || spec.needs("pb") || spec.needs("volume_ratio")) {
			basic, err := basicData(p.date)
			if err == nil {
				t.withoutTrade = map[string][]any{}
				for _, row := range basic.Items {
					if c := str(row[0]); (t.byCode[c] == nil || t.byCode[c].Close <= 0) && row[1] == p.date {
						t.withoutTrade[c] = row
					}
				}
			}
		}
		if needCapital {
			capital, err := premarket(p.date)
			t.shares = capital.rows
			if err != nil {
				out["shareError"] = err.Error()
			}
		}
	}
	if spec.needs("is_st") {
		out["stUnknown"] = t.stUnknown
	}
	if spec.needs("volume_ratio_rt") && len(scope) > 0 && len(p.rows) > 0 {
		t.pace = p.volumePace(dates, scope)
	}
	rows := make([]*securityRow, 0, len(scope))
	for _, code := range scope {
		r := t.row(code)
		if search == "" || strings.Contains(strings.ToUpper(r.Name+" "+code+" "+r.Spell), search) {
			rows = append(rows, r)
		}
	}
	if spec.plan.bars > 0 || slices.ContainsFunc(scanFields, spec.needs) {
		t.attachMarket(dates, spec, rows, out)
	}
	return rows
}

type securityRow struct {
	quote
	date, listed, source string
	st, suspended        any
	equity
	up, down float64
	deltas   obj
	ratioRT  any
	extra    obj
}

func membership(set map[string]bool, c string, incomplete bool) any {
	if set == nil || !set[c] && incomplete {
		return nil
	}
	return set[c]
}

func (t *tableFacts) base(c string) *securityRow {
	r := t.byCode[c]
	quoted := r != nil && !t.u.suspended[c]
	if !quoted {
		r = &securityRow{}
	}
	r.date, r.listed = t.date, t.u.listDates[c]
	r.suspended = membership(t.u.suspended, c, t.u.suspensionUnknown)
	if quoted {
		if r.Close > 0 && !r.retained && t.sample != nil {
			r.deltas = obj{}
			t.changes(c, r.deltas)
		}
		switch {
		case t.replay:
			r.source = "stk_mins"
		case t.live() || r.stamp != "":
			r.source = "rt_k"
		default:
			r.source = "daily"
		}
	} else {
		r.Code = c
		if old, ok := t.last[c]; ok && r.suspended != true {
			r.retained = true
			if !t.historical {
				r.Name = old.Name
			}
			r.seenHigh = old.seenHigh
		}
		r.basis(t.u, t.refs[c], t.live())
	}
	if !t.historical {
		if s, ok := t.u.names[c]; ok {
			if r.Name == "" {
				r.Name = s.Name
			}
			if r.Industry == "" || r.Industry == "未分类" {
				r.Industry = s.Industry
			}
			if r.Spell == "" {
				r.Spell = s.Spell
			}
		}
	}
	return r
}

func (t *tableFacts) row(c string) *securityRow {
	base := t.byCode[c]
	if base == nil {
		base = t.base(c)
	}
	copy := *base
	r := &copy
	r.st = membership(t.st, c, t.stUnknown)
	r.up, r.down = t.limits[c][0], t.limits[c][1]
	r.equity = t.shares[c]
	if t.pace.mean != nil {
		r.ratioRT = t.pace.ratio(r.quote)
	}
	if row := t.withoutTrade[c]; row != nil {
		r.applyBasic(row)
	}
	if t.historical {
		if !t.replay || r.Name == "" {
			r.Name = t.names[c]
		}
		r.Industry, r.Spell = "", ""
	}
	// Preserve daily_basic values and already published realtime calculations.
	// Replay applies its dated capital to this private copy.
	if r.floating > 0 && (r.Turn == nil || r.Cap == nil) {
		r.applyFloating(r.floating)
	}
	if r.TotalCap == nil && r.Close > 0 && r.total > 0 {
		mv := r.Close * r.total
		r.TotalCap = &mv
	}
	return r
}

func positiveCell(v float64) any {
	if v > 0 {
		return lineNumber(v)
	}
	return nil
}

func optionalCell(v *float64) any {
	if v != nil {
		return lineNumber(*v)
	}
	return nil
}

func (r *securityRow) value(field string) any {
	if value, ok := r.extra[field]; ok {
		return value
	}
	switch field {
	case "code":
		return r.Code
	case "name":
		if r.Name != "" {
			return r.Name
		}
	case "exchange":
		return r.Code[7:]
	case "board":
		return boardFor(r.Code)
	case "list_date":
		if r.listed != "" {
			return r.listed
		}
	case "industry":
		if r.Industry != "" && r.Industry != "未分类" {
			return r.Industry
		}
	case "is_st":
		return r.st
	case "suspended":
		return r.suspended
	case "price":
		return positiveCell(r.Close)
	case "pre_close":
		return positiveCell(r.Prev)
	case "open":
		return positiveCell(r.Open)
	case "high":
		return positiveCell(r.High)
	case "low":
		return positiveCell(r.Low)
	case "change_pct":
		if !r.NoPct && r.Close > 0 && r.Prev > 0 {
			return lineNumber(r.Pct)
		}
	case "change_amount":
		if r.Close > 0 && r.Prev > 0 {
			return r.changeAmount()
		}
	case "open_pct":
		return lineNumber(pct(r.Open, r.Prev))
	case "amplitude":
		return lineNumber(studies.Amplitude(r.High, r.Low, r.Prev))
	case "volume":
		return positiveCell(r.Vol)
	case "amount":
		return positiveCell(r.Amount)
	case "vwap":
		return positiveCell(r.VWAP)
	case "total_shares":
		return positiveCell(r.total)
	case "float_shares":
		return positiveCell(r.floating)
	case "total_mv":
		return optionalCell(r.TotalCap)
	case "float_mv":
		return optionalCell(r.Cap)
	case "turnover":
		return optionalCell(r.Turn)
	case "peak_pct":
		return lineNumber(r.peakPct())
	case "from_high_pct":
		if r.Close <= r.High {
			return lineNumber(r.fromHighPct())
		}
	case "vwap_bias_pct":
		return lineNumber(studies.Pct(r.Close, r.VWAP))
	case "limit_up":
		return positiveCell(r.up)
	case "limit_down":
		return positiveCell(r.down)
	case "limit_up_dist_pct":
		return lineNumber(studies.Pct(r.up, r.Close))
	case "pe_ttm":
		return optionalCell(r.PE)
	case "pb":
		return optionalCell(r.PB)
	case "volume_ratio_rt":
		return r.ratioRT
	case "volume_ratio":
		return optionalCell(r.Ratio)
	case "referenceSource":
		if r.RefSource != "" {
			return r.RefSource
		}
	case "referenceKind":
		q := r.quote
		q.NoPct = q.Prev <= 0
		meta := obj{}
		q.describeReference(meta)
		return meta[field]
	case "priceSource":
		if r.Close > 0 {
			return r.source
		}
	case "tradeTime":
		if r.rawMinute != "" {
			return r.rawMinute
		}
		if r.stamp != "" && r.sourceTime == "" {
			return iso(r.date) + " " + r.stamp
		}
	}
	return nil
}

// The last observed price belongs to presentation only. It is never a sort
// key, a formula input, or a vote in the current sample.
func (t tableFacts) display(r *securityRow) quote {
	if q, ok := t.last[r.Code]; ok && q.Close > 0 && r.suspended != true && r.Close <= 0 {
		return q
	}
	return r.quote
}
func (t tableFacts) cells(r *securityRow, fields []string) (obj, quote) {
	x := make(obj, len(fields))
	q := t.display(r)
	for _, id := range fields {
		x[id] = r.value(id)
		if q.retained {
			switch id {
			case "price":
				x[id] = positiveCell(q.Close)
			case "change_pct":
				if !q.NoPct {
					x[id] = q.Pct
				}
			}
		}
	}
	if q.observedAt != "" || q.retained || t.supplemented > 0 {
		t.describePrice(q, x)
		if q.stamp != "" && !t.live() && !t.replay && !q.retained {
			x["supplemental"] = true
		}
		if q.retained {
			x["updated"] = false
		}
	}
	return x, q
}

func (p *deskObservation) membershipDate() string {
	if p.memberDay != "" {
		return p.memberDay
	}
	return p.anchor
}

func (p *deskObservation) memberSet(board string) (map[string]bool, error) {
	d := p.membershipDate()
	if sets, err := memberSets(d); err == nil && len(sets[board]) > 0 {
		return sets[board], nil
	}
	return boardMembers(d, board)
}

// Closing and live rankings use the same price eligibility as selectRows.
// A retained price is kept only in t.last, never in the current sample.
func (t tableFacts) boardFrame() *frame {
	f := *t.frame
	// Request the same event facts as the member table, including a
	// published limit list when it exists. Never mutate the shared quotes.
	choices := t.selectRows(nil, slices.Sorted(maps.Keys(t.byCode)), tableRequest{fields: []string{"is_zt", "in_zt"}}, "", obj{})
	f.rows = make([]quote, 0, len(choices))
	f.banded = map[string]bool{}
	for _, r := range choices {
		if r.Close <= 0 || r.retained || r.suspended == true {
			continue
		}
		q := r.quote
		if up, ok := r.memberLimit().(bool); ok {
			f.banded[r.Code] = true
			if up {
				q.Pool = "zt"
			} else if q.Pool == "zt" {
				q.Pool = ""
			}
		}
		f.rows = append(f.rows, q)
	}
	f.stats = summarize(f.rows)
	f.sample = takeSample(&f)
	return &f
}

func (r *securityRow) memberLimit() any {
	if official := r.value("in_zt"); official != nil {
		return official
	}
	return r.value("is_zt")
}

// Keep the two public wire formats. The filter and both projections consume
// the same typed fields; a carried price never supplies a current delta.
func (t tableFacts) deskRow(r *securityRow, member bool) obj {
	x, q := t.cells(r, []string{"code", "name", "price", "change_pct", "amount", "float_mv", "volume_ratio"})
	if x["priceSource"] == nil {
		t.describePrice(q, x)
	}
	if r.Close <= 0 || q.retained {
		x["updated"] = false
	}
	if x["name"] == nil {
		x["name"] = r.Code
	}
	maps.Copy(x, r.deltas)
	if member {
		x["comparable"] = r.Close > 0 && !r.NoPct && !r.retained && r.suspended != true
		x["turnover_rate"], x["pe"], x["pb"], x["total_mv"] = r.value("turnover"), r.value("pe_ttm"), r.value("pb"), r.value("total_mv")
		x["change"], x["volume"] = r.value("change_amount"), r.value("volume")
		if r.Shares > 0 {
			x["volumeShares"] = r.Shares
		}
		x["main_net"], x["main_net_pct"] = r.value("main_net"), r.value("main_net_pct")
		x["limit_up"] = r.memberLimit()
	} else {
		x["close"], x["pct"], x["ratio"] = x["price"], x["change_pct"], x["volume_ratio"]
		delete(x, "price")
		delete(x, "change_pct")
		delete(x, "volume_ratio")
		x["turn"], x["volume_ratio_rt"], x["pool"] = r.value("turnover"), r.value("volume_ratio_rt"), r.Pool
		x["industry"], x["spell"] = r.value("industry"), r.Spell
		x["fromHigh"], x["peak"] = r.value("from_high_pct"), r.value("peak_pct")
		if q.Prev > 0 && !q.NoPct {
			x["prev"] = q.Prev
		}
	}
	q.describeReference(x)
	return x
}
