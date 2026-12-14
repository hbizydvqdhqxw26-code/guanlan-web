package main

import studies "guanlanweb/studies"

func (p *deskObservation) live() bool { return p.anchor != p.date && !p.replay }

// Only references to immutable source data and query-local indexes. In particular,
// historical names must never be taken from dailyQuote's current directory.
type tableFacts struct {
	*deskObservation
	u            *universe
	byCode       map[string]*quote
	historical   bool
	names        map[string]string
	withoutTrade map[string][]any
	shares       map[string]equity
	st           map[string]bool
	stUnknown    bool
	limits       map[string][2]float64
	refs         map[string]float64
	pace         volumePace
}

func (p *deskObservation) tableFacts(u *universe, scope []string, spec tableRequest, search bool, out obj) tableFacts {
	t := tableFacts{deskObservation: p, u: u, byCode: make(map[string]*quote, len(p.rows)),
		st: p.st, stUnknown: p.stPartial || p.st == nil, shares: p.shares, limits: p.limits}
	t.historical = p.replay || p.date != today()
	supplements := 0
	for i := range p.rows {
		q := &p.rows[i]
		t.byCode[q.Code] = q
		if p.anchor == p.date && q.stamp != "" {
			supplements++
		}
	}
	if supplements > 0 {
		out["supplemented"], out["sampleOnly"] = true, true
		out["mixed"] = supplements < len(p.rows)
	}
	if cv, ok := p.stats["coverage"].(coverage); ok {
		t.refs = cv.untradedRefs
	} else if p.live() {
		t.refs = p.coverage.untradedRefs
		if p.coverage.Listed > 0 {
			out["coverage"], out["sampleOnly"] = p.coverage, p.coverage.err() != nil
		}
	} else if !p.replay && p.stats["error"] != nil {
		// dayFor rejects a whole day with no usable trades. Its cached raw
		// rows may still have independently valid trading references.
		_, cv, _ := u.observeDaily()
		out["coverage"], t.refs = cv, cv.untradedRefs
	}
	if t.limits == nil && (spec.needs("limit_up") || spec.needs("limit_down") || spec.needs("limit_up_dist_pct") || spec.anyOf("is_zt", "is_dt", "opened", "touched") || spec.plan.events) {
		t.limits = dailyLimits(p.date, u.bands)
	}
	if !p.live() && len(scope) > 0 {
		if t.historical && (spec.needs("name") || search) {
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
			if q == nil {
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
					if c := str(row[0]); t.byCode[c] == nil && row[1] == p.date {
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
	return t
}

type securityRow struct {
	quote
	date, listed, source string
	st, suspended        any
	equity
	up, down float64
	ratioRT  any
	extra    obj
}

func membership(set map[string]bool, c string, incomplete bool) any {
	if set == nil || !set[c] && incomplete {
		return nil
	}
	return set[c]
}

func (t *tableFacts) row(c string) *securityRow {
	r := &securityRow{date: t.date, listed: t.u.listDates[c], equity: t.shares[c],
		st: membership(t.st, c, t.stUnknown), suspended: membership(t.u.suspended, c, t.u.suspensionUnknown)}
	r.up, r.down = t.limits[c][0], t.limits[c][1]
	if q := t.byCode[c]; q != nil && r.suspended != true {
		r.quote = *q
		r.ratioRT = t.pace.ratio(*q)
		switch {
		case t.replay:
			r.source = "stk_mins"
		case t.live() || q.stamp != "":
			r.source = "rt_k"
		default:
			r.source = "daily"
		}
	} else {
		r.Code = c
		if old, ok := t.carried[c]; ok && r.suspended != true {
			r.retained = true
			r.seenHigh = old.seenHigh
		}
		r.basis(t.u, t.refs[c], t.live())
		if row := t.withoutTrade[c]; row != nil {
			var basic quote
			basic.applyBasic(row)
			r.PE, r.PB, r.Ratio = basic.PE, basic.PB, basic.Ratio
		}
	}
	if t.historical {
		if !t.replay || r.Name == "" {
			r.Name = t.names[c]
		}
		r.Industry, r.Spell = "", ""
	} else if s, ok := t.u.names[c]; ok {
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
	// Preserve daily_basic values and already published realtime calculations.
	// Replay applies its dated capital to this private copy.
	r.applyFloating(r.floating)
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
