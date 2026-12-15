package main

import (
	"cmp"
	"fmt"
	studies "guanlanweb/studies"
	"maps"
	"net/url"
	"slices"
	"strings"
	"time"
)

// Feedback needs a daily return. Promotion needs a known outcome for yesterday’s member.
// Keep the would-be top rung visible even on days when every leader falls.
func deriveFeedback(s obj, p poolSet) {
	current, haveUp := s["zt"].([]obj)
	prior, haveBase := s["yzt"].([]obj)
	levels := map[string]int{}
	down := map[string]bool{}
	top := 0
	for _, r := range current {
		n := r["level"].(int)
		levels[str(r["code"])] = n
		top = max(top, n)
	}
	for _, r := range p.Rows["dt"] {
		down[full(r.C)] = true
	}
	missing := []obj{}
	absent := map[int]int{}
	if haveBase {
		for _, r := range prior {
			if r["pct"] == nil {
				missing = append(missing, obj{"code": r["code"], "name": r["name"], "level": r["level"]})
			}
		}
		s["excluded"] = missing
		s["priorTotal"] = len(prior)
	}
	type result struct {
		base, pass, priced int
		sum                float64
	}
	by := map[int]*result{}
	all := result{}
	outcomes := map[string]int{"advanced": 0, "red": 0, "flat": 0, "green": 0, "limitDown": 0}
	complete := haveUp && p.Rows["dt"] != nil
	losses := 0
	for _, r := range prior {
		code := str(r["code"])
		pct := num(r["pct"])
		target := r["level"].(int) + 1
		top = max(top, target)
		if by[target] == nil {
			by[target] = &result{}
		}
		g := by[target]
		if r["pct"] != nil {
			g.priced++
			g.sum += pct
			all.priced++
			all.sum += pct
			if pct <= -5 {
				losses++
				r["loss"] = true
			}
		}
		level, listed := levels[code]
		if !haveUp || target < 2 || listed && level < 1 || p.Estimated && !p.decided[code] || !listed && p.PoolError != "" {
			absent[target]++
			continue
		}
		g.base++
		all.base++
		r["todayLevel"] = levels[code]
		r["promoted"] = levels[code] == target
		if levels[code] == target {
			g.pass++
			all.pass++
		}
		if !complete || r["pct"] == nil && !down[code] && levels[code] != target {
			continue
		}
		key := "flat"
		switch {
		case levels[code] == target:
			key = "advanced"
		case down[code]:
			key = "limitDown"
		case pct > 0:
			key = "red"
		case pct < 0:
			key = "green"
		}
		outcomes[key]++
		r["outcome"] = key
	}
	if haveBase {
		if complete {
			s["outcomes"] = outcomes
		}
		s["premiumBase"] = all.priced
		if all.priced > 0 {
			s["losses"] = losses
			s["premium"] = round(all.sum/float64(all.priced), 2)
		}
		s["promotionBase"] = all.base
		if all.base > 0 {
			s["advanced"] = all.pass
			s["promotion"] = round(100*float64(all.pass)/float64(all.base), 2)
		}
	}
	if !haveUp {
		return
	}
	rungs := []obj{}
	for n := max(1, top); n > 0; n-- {
		rows := []obj{}
		for _, r := range current {
			if r["level"] == n {
				rows = append(rows, r)
			}
		}
		if n > s["height"].(int) && by[n] == nil && absent[n] == 0 && n > 1 {
			continue
		}
		rung := obj{"level": n, "count": len(rows), "members": rows, "broken": p.PoolError == "" && absent[n] == 0 && len(rows) == 0 && n < s["height"].(int)}
		if n > 1 && haveBase {
			rung["excluded"] = absent[n]
			rung["base"] = 0
			if g := by[n]; g != nil {
				rung["base"], rung["advanced"] = g.base, g.pass
				if g.priced > 0 {
					rung["avg"] = round(g.sum/float64(g.priced), 2)
				}
				if g.base > 0 {
					rung["rate"] = round(100*float64(g.pass)/float64(g.base), 2)
				}
			}
		}
		rungs = append(rungs, rung)
	}
	s["rungs"] = rungs
}

type frame struct {
	received                string
	carried                 map[string]quote // Last individual observations absent from rows. Never sampled.
	free                    map[string]bool
	stockDigest, factDigest [32]byte

	observed             []obj
	identity             *universe
	limits               map[string][2]float64
	coverage             coverage
	shares               map[string]equity
	st, suspended        map[string]bool
	stPartial            bool
	priorError           string
	digest               [32]byte
	published            int64
	depth                map[string]l1
	lagging              int
	banded               map[string]bool
	sample, base         *sample
	date, start, end, at string
	total                int
	replay               bool
	rows                 []quote
	stats, sent          obj
	index                []obj
	limitCoverage        int
	turnover             obj
}

func indexAmount(t table, day string) obj {
	var a, b []any
	for _, r := range t.Items {
		stamp := str(r[1])
		if len(stamp) != 19 || stamp[:10] != iso(day) || num(r[4]) <= 0 {
			continue
		}
		switch r[0] {
		case "000001.SH":
			a = r
		case "399106.SZ":
			b = r
		}
	}
	if a == nil || b == nil {
		return nil
	}
	hhmm := max(str(a[1])[11:16], str(b[1])[11:16])
	if hhmm < "09:25" {
		return nil
	}
	return obj{"time": min("15:00", hhmm), "shAmount": a[4], "szAmount": b[4], "source": "rt_idx_k", "shAt": str(a[1])[11:], "szAt": str(b[1])[11:], "today": round(num(a[4])+num(b[4]), 0)}
}

func previousDay(dates []string, day string) string {
	for _, d := range dates {
		if d < day {
			return d
		}
	}
	return ""
}

// Identity, timestamps and OHLC were checked against this same table.
func parseFrame(u *universe, t table, at string) (*frame, error) {
	f := &frame{identity: u, date: u.day, start: "23:59:59", total: len(u.listed), at: at}
	for _, r := range t.Items {
		if num(r[7]) <= 0 || r[8] == 0.0 {
			continue
		}
		stamp := str(r[2])
		f.start = min(f.start, stamp[11:])
		f.end = max(f.end, stamp[11:])
		q := quote{stamp: stamp[11:], observedAt: at, Code: str(r[0]), Name: str(r[1]), Open: num(r[4]), High: num(r[5]), Low: num(r[6]), Close: num(r[7]), Vol: studies.Hands(num(r[8])), Shares: num(r[8]), Amount: num(r[9])}
		q.basis(u, r[3], true)
		q.VWAP, _ = studies.CalcDailyVWAP(q.Amount, q.Vol, q.Low, q.High)
		f.rows = append(f.rows, q)
	}
	if len(f.rows) == 0 {
		return nil, fmt.Errorf("快照无有效成交")
	}
	slices.SortFunc(f.rows, func(a, b quote) int { return cmp.Or(cmp.Compare(b.Pct, a.Pct), cmp.Compare(a.Code, b.Code)) })
	return f, nil
}

// Daily exchange price bands, not a rounded percent threshold.
func dailyLimits(day string, bounds table) (map[string][2]float64, map[string]bool) {
	limits := make(map[string][2]float64, len(bounds.Items))
	free := map[string]bool{}
	for _, r := range bounds.Items {
		if len(r) != 5 || r[1] != day {
			continue
		}
		if up, down, unlimited := limitPrices(r); unlimited {
			free[str(r[0])] = true
		} else if up > 0 {
			limits[str(r[0])] = [2]float64{up, down}
		}
	}
	return limits, free
}

// Today's intraday streak can only use the previous published closing pool.
func (f *frame) enrich(prior []poolRow, bounds table) {
	f.banded = map[string]bool{}
	f.limitCoverage = 0
	touchSample := 0
	f.limits, f.free = dailyLimits(f.date, bounds)
	p := poolSet{Rows: map[string][]poolRow{}, Estimated: true, decided: f.banded, PriorError: f.priorError}
	prev := indexPool(prior, f.priorError != "")
	pct := map[string]float64{}
	for i := range f.rows {
		q := &f.rows[i]
		if !q.NoPct {
			pct[q.Code] = q.Pct
		}
		b := f.limits[q.Code]
		q.Pool, q.Level, q.Bin = "", 0, ""
		e := q.events(b[0], b[1], f.free[q.Code])
		if b[0] > 0 && e.upper != nil && (f.replay || !f.st[q.Code]) {
			if e.touched != nil {
				touchSample++
			}
			f.limitCoverage++
			f.banded[q.Code] = true
			switch {
			case e.upper == true:
				q.Pool = "zt"
				if level := prev.rows[q.Code].Lbc; level > 0 {
					q.Level = level + 1
				} else if prev.member(q.Code) == false {
					q.Level = 1
				}
			case e.lower == true:
				q.Pool = "dt"
				if e.opened == true {
					p.Rows["zb"] = append(p.Rows["zb"], poolRow{NoPct: q.NoPct, C: q.Code[:6], N: q.Name, Zdp: q.Pct})
				}
			case e.opened == true:
				q.Pool = "zb"
			}
			if q.Pool != "" {
				p.Rows[q.Pool] = append(p.Rows[q.Pool], poolRow{NoPct: q.NoPct, C: q.Code[:6], N: q.Name, Zdp: q.Pct, Lbc: q.Level})
			}
		}
		if b[0] > 0 && e.upper != nil {
			q.classifyBin(q.Pool == "zt", q.Pool == "dt")
		}
	}
	if f.limitCoverage > 0 {
		for _, k := range []string{"zt", "dt", "zb"} {
			if p.Rows[k] == nil && (k != "zb" || touchSample > 0) {
				p.Rows[k] = []poolRow{}
			}
		}
	}
	attachPrior(&p, prior, pct)
	markMissing(&p)
	f.sent = poolSummary(f.date, p)
	f.sent["touchSample"] = touchSample
	if touchSample < f.limitCoverage {
		f.sent["sampleOnly"] = true
		f.sent["touchUnknown"] = f.limitCoverage - touchSample
	}
	if prior == nil {
		for _, k := range []string{"rungs", "groups", "height", "multi", "firstCount"} {
			delete(f.sent, k)
		}
		if rs, ok := f.sent["zt"].([]obj); ok {
			for _, r := range rs {
				delete(r, "level")
			}
		}
	}
	f.stats = summarize(f.rows)
	f.stats["binSource"] = "价格推算 · 涨跌停不含 ST"
	if f.replay {
		f.stats["binSource"] = "价格推算 · 含 ST"
	} else if f.st == nil || f.stPartial {
		f.stats["binSource"] = "价格推算 · ST 排除不完整"
	}
	f.stats["date"] = f.date
	f.stats["source"] = "Tushare rt_k"
	if f.depth != nil {
		f.coverage.describe(f.stats)
		if f.stats["sampleOnly"] == true {
			f.sent["sampleOnly"] = true
			f.sent["coverage"] = f.coverage
		}
	}
	if !f.replay && (f.st == nil || f.stPartial) {
		f.sent["sampleOnly"] = true
		f.sent["source"] = "价格 × 当日限价 · ST 排除不完整"
		f.stats["stIncomplete"] = true
		f.sent["stIncomplete"] = true
	}
	f.stats["missingPools"] = p.Missing
}

func sampleMembers(rows []quote, group string) ([]obj, error) {
	result := []obj{}
	for _, q := range rows {
		if q.NoPct && group != "above" && group != "all" && !strings.HasPrefix(group, "bin.") {
			continue
		}
		var hit bool
		switch group {
		case "up":
			hit = q.Pct > 0
		case "down":
			hit = q.Pct < 0
		case "flat":
			hit = q.Pct == 0
		case "above":
			hit = q.VWAP > 0 && q.Close > q.VWAP
		case "bigUp":
			hit = q.Pct > 5
		case "bigDown":
			hit = q.Pct < -5
		case "主板", "科创板", "北交所", "创业板":
			hit = boardFor(q.Code) == group
		case "all":
			hit = true
		default:
			if !strings.HasPrefix(group, "bin.") || !slices.ContainsFunc(msBreadthBinDefs, func(b breadthBinDef) bool { return b.key == group[4:] }) {
				return nil, fmt.Errorf("未知分组")
			}
			hit = q.Bin == group[4:]
		}
		if hit {
			r := obj{"code": q.Code, "name": q.Name, "pct": q.Pct, "close": q.Close, "amount": q.Amount}
			q.describeReference(r)
			result = append(result, r)
		}
	}
	slices.SortFunc(result, func(a, b obj) int {
		return cmp.Or(cmp.Compare(num(b["amount"]), num(a["amount"])), cmp.Compare(str(a["code"]), str(b["code"])))
	})
	return result, nil
}

// Resolve a single process group from the requested replay frame. The same
// pool rows drive the displayed totals, including a touch followed by limit down.
func (f *frame) members(group string) ([]obj, error) {
	if strings.HasPrefix(group, "bin.") && (len(f.rows) == 0 || f.stats["binSample"] == 0) {
		return nil, fmt.Errorf("缺少涨跌分档依据")
	}
	keys := map[string][]string{"atUp": {"zt"}, "atDown": {"dt"}, "offHigh": {"zb"}, "touched": {"zt", "zb"}, "priorMatched": {"yzt"}}
	if keys[group] == nil {
		return sampleMembers(f.rows, group)
	}
	if !f.replay {
		return nil, fmt.Errorf("过程名单须指定 until")
	}
	selected := map[string]bool{}
	for _, k := range keys[group] {
		rows, ok := f.sent[k].([]obj)
		if !ok {
			return nil, fmt.Errorf("观察时点缺少对应样本")
		}
		for _, r := range rows {
			if k != "yzt" || r["pct"] != nil {
				selected[str(r["code"])] = true
			}
		}
	}
	var rows []quote
	for _, q := range f.rows {
		if selected[q.Code] {
			rows = append(rows, q)
		}
	}
	return sampleMembers(rows, "all")
}

func replayFrame(day, prev, until string) (*frame, error) {
	return memo("replay"+day+until, postTTL(day, 15*time.Minute), func() (*frame, error) {
		a, e := rebuild(day, prev, until, observationStep)
		if e != nil {
			return nil, e
		}
		if len(a.Last) == 0 || len(a.Rows) == 0 {
			return nil, fmt.Errorf("%s %w · stk_mins 截止点为空", until, errNoReplay)
		}
		t, _ := priceBands(day)
		u, e := identities(day)
		if e != nil {
			return nil, e
		}
		prior, priorErr := limitList(prev)
		u = u.withBands(t)
		names := priorNames(prev)
		through := str(a.Rows[len(a.Rows)-1]["time"])
		f := &frame{received: a.Received, identity: u, date: day, total: a.Requested, replay: true, start: str(a.Rows[0]["time"]) + ":00", end: through + ":00", at: iso(day) + " " + through + ":00"}
		for _, x := range a.Last {
			if x.Amount <= 0 && !x.MissingAmount || x.Close <= 0 {
				continue
			}
			q := x.prices()
			q.Name, q.rawMinute = names[x.Code], a.RawTimes[x.Code]
			if q.rawMinute != "" && q.rawMinute < f.at {
				// An earlier interval is the extent of known bars, not a trade timestamp.
				q.barThrough, q.rawMinute = q.rawMinute, ""
				q.retained = true
			}
			if !x.MissingVolume && x.Shares > 0 {
				q.Shares, q.Vol = x.Shares, studies.Hands(x.Shares)
				q.VWAP = x.average
			}
			q.basis(u, nil, false)
			if q.retained {
				if f.carried == nil {
					f.carried = map[string]quote{}
				}
				f.carried[q.Code] = q
			} else {
				f.rows = append(f.rows, q)
			}
		}
		if priorErr != nil && prior != nil {
			f.priorError = priorErr.Error()
		}
		f.enrich(prior["zt"], t)
		if len(f.rows) < len(u.listed)-len(u.suspended) || u.directoryIncomplete || u.suspensionUnknown || a.Partial {
			f.stats["sampleOnly"] = true
			f.stats["coverage"] = coverage{Listed: len(u.listed), Expected: len(u.listed) - len(u.suspended), Suspended: len(u.suspended), Returned: a.Returned, Valid: len(f.rows), Comparable: int(numeric(f.stats["total"])), DirectoryIncomplete: u.directoryIncomplete, SuspensionUnknown: u.suspensionUnknown, State: "partial"}
			f.sent["sampleOnly"] = true
		}
		f.sample = takeSample(f)
		if n := len(a.Rows); n > 1 && len(a.Previous) > 0 {
			k := str(a.Rows[n-2]["time"]) + ":00"
			if k < f.end && sameSession(k, f.end) {
				f.base = &sample{k, num(a.Rows[n-2]["median"]), map[string]tick{}}
				for _, b := range a.Previous {
					if ref, _ := reference(nil, false, u.refs[b.Code]); (b.Amount > 0 || b.MissingAmount) && b.Close > 0 && ref > 0 {
						f.base.rows[b.Code] = tick{pct: pct(b.Close, ref), amount: b.Amount}
					}
				}
			}
		}
		f.stats["source"] = "Tushare stk_mins × stk_limit · 含 ST，简称取上日 bak_basic"
		delete(f.stats, "above")
		f.sent["source"] = "分钟末价格 × 当日限价 · 含 ST · 连板基数取昨日正式池（不含 ST）"
		return f, nil
	})
}

// A missing market-wide minute file cannot invalidate index bars.
func replayIndices(day, prev, until string) []obj {
	rows := marketIndices(prev)
	var jobs []func()
	for _, x := range rows {
		jobs = append(jobs, func() {
			ref := num(x["close"])
			delete(x, "close")
			delete(x, "pct")
			rows, err := minuteIndex(str(x["code"]), day, until, false)
			var key string
			for k, r := range rows {
				if k <= until && k > key && num(r["close"]) > 0 {
					key = k
				}
			}
			close := num(rows[key]["close"])
			if close > 0 {
				x["close"], x["time"] = close, key
				if ref > 0 {
					x["pct"] = pct(close, ref)
				}
			}
			if err != nil {
				x["error"] = err.Error()
			}
		})
	}
	parallel(jobs...)
	return rows
}

func observe(dates []string, day string, p url.Values) (obj, error) {
	return observeAt(dates, day, p, false)
}
func observeAt(dates []string, day string, p url.Values, indicesOnly bool) (obj, error) {
	var f *frame
	var e error
	explicit := p.Get("mode") == "live"
	if p.Get("mode") != "" && !explicit {
		return nil, fmt.Errorf("未知时点")
	}
	if explicit && (day != "" || p.Has("until")) {
		return nil, fmt.Errorf("最新快照不接受日期或回放时点")
	}
	if day == "" {
		day = dates[0]
	}
	if !slices.Contains(dates, day) {
		return nil, fmt.Errorf("无此交易日")
	}
	phase, stage := "历史收盘", "历史收盘"
	if day == dates[0] {
		s := session(dates)
		phase, stage = str(s["phase"]), str(s["stage"])
	}
	until := cutoff(day, now())
	replay := p.Has("until")
	live := explicit || currentFeed(dates, day, "", p)
	if p.Get("asof") != "" && (!live || replay) {
		return nil, fmt.Errorf("原始发布版本请用 archive date=%s asof=版本 查询，历史重建另用 until", day)
	}
	settling := !explicit && closingObservation(day, p)
	var last *frame
	if settling {
		if latestFrame, _ := latest(); latestFrame != nil && latestFrame.date == day {
			last = latestFrame
		}
	}
	indexSource := "Tushare index_daily"
	switch {
	case replay:
		if !validEnd(p.Get("until"), replayCeiling(day)) {
			return nil, fmt.Errorf("观察截止时间无效或尚未到达")
		}
		until = p.Get("until")
		phase, stage = "分钟回放", "分钟回放"
		prev := previousDay(dates, day)
		if prev == "" {
			return nil, fmt.Errorf("缺上个交易日")
		}
		indexSource = "Tushare idx_mins"
		if daySequence(day, until) {
			indexSource = "Tushare rt_idx_min_daily 或 idx_mins"
		}
		if indicesOnly {
			return obj{"date": day, "previous": prev, "cutoff": until, "phase": phase, "stage": stage, "live": false, "replay": true, "indices": replayIndices(day, prev, until), "indexSource": indexSource}, nil
		}
		f, e = replayFrame(day, prev, until)
		if e != nil {
			return nil, e
		}
	case live:
		f, e = stream.read(p.Get("asof"))
		if e != nil || f.date != day {
			if explicit || p.Get("asof") != "" || p.Get("group") != "" {
				if e != nil {
					return nil, e
				}
				return nil, fmt.Errorf("%s 当日快照未到，最新报价日为 %s", day, f.date)
			}
			// A cold start still has a dated session and previous close.
			f = &frame{date: day, stats: obj{"date": day, "sampleOnly": true, "pending": true}, sent: obj{"date": day, "sampleOnly": true}}
		}
		if settling && last != nil {
			if d, err := dayFor(day); err == nil && len(d.Rows) > 0 {
				f = closingBreadth(f, combineClosing(d, last))
			}
		}
		if !settling && len(f.end) >= 5 {
			until = min(cutoff(day, now()), f.end[:5])
		}
		indexSource = "Tushare rt_idx_k"
	default:
		d, e := dayFor(day)
		if e != nil {
			status, _ := closing(day)
			cv := status["daily"].(coverage)
			stats := summarize(nil)
			stats["date"], stats["coverage"], stats["sampleOnly"], stats["error"] = day, cv, true, e.Error()
			d = &dayData{Summary: stats}
		}
		f = &frame{received: d.received, date: day, rows: d.Rows, stats: d.Summary, sent: sentimentSummary(day), total: d.Summary["coverage"].(coverage).Listed}
	}
	if g := p.Get("group"); g != "" {
		if live && !settling && p.Get("asof") != f.at {
			return nil, fmt.Errorf("快照已更新，请刷新后再查看对应样本")
		}
		if g == "above" && f.stats["abovePct"] == nil {
			return nil, fmt.Errorf("缺有效成交均价")
		}
		list, e := f.members(g)
		if e != nil {
			return nil, e
		}
		return obj{"date": day, "group": g, "cutoff": until, "rows": list, "at": f.at, "observation": f.observation(live, list)}, nil
	}
	prev := previousDay(dates, day)
	if prev == "" {
		return nil, fmt.Errorf("缺上个交易日")
	}
	index := f.index
	if replay {
		// Stock-only screens, cohorts and research samples do not consume indices.
		index = replayIndices(day, prev, until)
	} else if settling || !live {
		index = marketIndices(day)
		if last != nil {
			indexSource = "Tushare index_daily / rt_idx_k"
			for i, x := range index {
				if x["close"] != nil {
					continue
				}
				for _, a := range last.index {
					if a["code"] == x["code"] {
						index[i] = maps.Clone(a)
						index[i]["final"] = false
						if index[i]["source"] == nil {
							index[i]["source"] = "rt_idx_k"
						}
						break
					}
				}
			}
		}
	}
	aligned := make([]obj, 0, len(indices))
	for _, info := range indices {
		x := obj{"name": info[1], "code": info[0]}
		for _, a := range index {
			if a["code"] == info[0] {
				for k, v := range a {
					x[k] = v
				}
			}
		}
		if (live || replay) && x["close"] != nil && x["final"] == nil {
			x["final"] = false
		}
		// Never derive an index-versus-breadth gap across observation modes.
		alignedSample := !live && !replay
		if live || replay {
			alignedSample = x["final"] != true && sameSession(str(x["time"]), f.end)
		} else if settling {
			alignedSample = x["final"] != false
		}
		if covers(f.stats, "total") && x["pct"] != nil && f.stats["median"] != nil && alignedSample {
			x["gap"] = round(num(x["pct"])-num(f.stats["median"]), 2)
			x["opposite"] = num(x["pct"])*num(f.stats["median"]) < 0
		}
		aligned = append(aligned, x)
	}
	index = aligned
	result := obj{"date": day, "live": live, "indexSource": indexSource, "replay": replay, "phase": phase, "cutoff": until, "estimated": live || replay, "sampleOnly": f.stats["sampleOnly"] == true, "previous": prev, "market": f.stats, "emotion": f.sent, "indices": index, "universe": f.total, "requested": now().Format(time.DateTime)}
	result["stage"] = stage
	if cv, ok := f.stats["coverage"].(coverage); ok {
		result["coverageDetails"] = cv.details
	}
	if f.stats["mixed"] == true {
		mixed := *f
		mixed.end = ""
		result["observation"] = mixed.observation(false, f.stats)
	} else {
		result["observation"] = f.observation(live, []any{f.stats, f.sent, index})
	}
	if !live && !replay && day == today() && last == nil && stream.archive != nil && p.Get("panels") != "1" {
		if points, _, err := readTape(day, true); err != nil {
			result["archiveError"] = err.Error()
		} else if len(points) > 0 {
			result["observed"], result["lastObservation"] = points, points[len(points)-1]["version"]
		}
	}
	var official *dayData
	if settling {
		if last != nil {
			result["observed"], result["lastObservation"] = last.observed, last.at
			result["emotion"], result["estimated"] = last.sent, true
			if !live || f.stats["mixed"] == true {
				result["lastCoverage"], result["lastDetails"] = last.coverage, last.coverage.details
			}
			if last.turnover != nil {
				result["turnover"] = last.turnover
			}
		}
		// Keep the official-only denominator separately auditable.
		official, _ = dayFor(day)
		if official != nil {
			result["officialMarket"] = official.Summary
		}
		if pools := sentimentSummary(day); pools["zt"] != nil || pools["dt"] != nil || pools["zb"] != nil {
			result["emotion"], result["estimated"] = pools, false
		}
	}
	if !replay && (!live || phase == "已收盘") {
		status, _ := closing(day)
		result["closeStatus"] = status
	}
	if p.Get("panels") == "1" {
		result["breadth"] = splitBreadth(f.rows)
		prices := map[string]quote{}
		for _, q := range f.rows {
			prices[q.Code] = q
		}
		sent := result["emotion"].(obj)
		mood := maps.Clone(sent)
		for _, k := range []string{"zt", "zb", "dt", "yzt"} {
			group, ok := sent[k].([]obj)
			if !ok {
				continue
			}
			rows := []obj{}
			for _, r := range group {
				x := maps.Clone(r)
				if q, found := prices[str(r["code"])]; found {
					x["close"] = q.Close
					if !q.NoPct {
						x["pct"] = q.Pct
					}
					if settling {
						q.describeClose(day, x)
					}
					if q.Amount > 0 {
						x["amount"] = q.Amount
					} else {
						delete(x, "amount")
					}
				}
				rows = append(rows, x)
			}
			mood[k] = rows
		}
		result["emotion"] = mood
		result["structure"] = sentimentDetails(sent, result["estimated"] == true)
		trimmed := make([]obj, 0, len(index))
		for _, x := range index {
			item := obj{}
			for _, k := range []string{"name", "code", "close", "pct", "gap", "time", "opposite", "source", "final"} {
				if x[k] != nil {
					item[k] = x[k]
				}
			}
			trimmed = append(trimmed, item)
		}
		result["indices"] = trimmed
	}
	if replay {
		result["at"], result["limitCoverage"], result["end"] = f.at, f.limitCoverage, f.end
	}
	if live {
		if f.turnover != nil {
			result["turnover"] = f.turnover
		}
		result["start"], result["end"], result["at"], result["limitCoverage"] = f.start, f.end, f.at, f.limitCoverage
		stream.mu.RLock()
		if stream.state["date"] == day {
			result["failedDetails"] = stream.state["failedDetails"]
			result["failedCoverage"] = stream.state["failedCoverage"]
		}
		stream.mu.RUnlock()
		result["feed"] = feedStatus()
		result["observed"] = f.observed
		status := result["feed"].(obj)
		result["current"] = day == today() && status["at"] == f.at && status["stale"] != true
	}
	if p.Get("panels") == "1" {
		delete(result, "observed")
	}
	return result, nil
}

// Explicit cutoffs are always historical, including an earlier point today.
func currentFeed(dates []string, day, code string, p url.Values) bool {
	if p.Has("until") || day != today() || day != dates[0] {
		return false
	}
	if p.Get("asof") != "" || cutoff(day, now()) < "15:00" {
		return true
	}
	// Use the same accepted rows for coverage and per-symbol handoff.
	// Never start dayFor here. Its pools and fundamentals are independent.
	f, e := latest()
	if e != nil || f.date != day {
		return false
	}
	stock := code != "" && !benchmarkCode(code)
	if d, ok := published[*dayData]("day" + day); ok && d != nil {
		if cv, ok := d.Summary["coverage"].(coverage); ok {
			_, official := d.ByCode[code]
			return cv.err() != nil && (!stock || !official)
		}
	}
	daily, cv, err := observedDaily(day)
	if err == nil && cv.err() == nil {
		return false
	}
	return !stock || !slices.ContainsFunc(daily.Items, func(r []any) bool { return r[0] == code })
}

func closingObservation(day string, p url.Values) bool {
	return !p.Has("until") && !p.Has("asof") && day == today() && cutoff(day, now()) == "15:00"
}

// The same per-symbol handoff backs lists and breadth. Carried prices
// remain visible only in individual lookups.
func closingBreadth(last *frame, d *dayData) *frame {
	f := *last
	f.rows = make([]quote, 0, len(d.Rows))
	accepted := map[string]bool{}
	for _, q := range d.Rows {
		if q.retained || q.Close <= 0 {
			continue
		}
		f.rows = append(f.rows, q)
		accepted[q.Code] = true
	}
	slices.SortFunc(f.rows, func(a, b quote) int { return cmp.Or(cmp.Compare(b.Pct, a.Pct), cmp.Compare(a.Code, b.Code)) })
	f.stats = summarize(f.rows)
	cv, ok := d.Summary["coverage"].(coverage)
	if !ok {
		cv = last.coverage
	}
	cv.Valid, cv.Comparable = len(f.rows), int(numeric(f.stats["total"]))
	cv.Missing = max(0, cv.Expected-cv.Valid)
	cv.Returned = len(f.rows)
	cv.details = nil
	cv.BadTime, cv.Invalid, cv.Duplicate, cv.Unknown = 0, 0, 0, 0
	for _, issue := range last.coverage.details {
		if !accepted[issue.Code] {
			cv.details = append(cv.details, issue)
		}
	}
	if cv.err() == nil {
		cv.State = "complete"
	} else {
		cv.State = "partial"
	}
	f.stats["date"], f.stats["coverage"], f.stats["sampleOnly"] = f.date, cv, cv.err() != nil
	f.stats["mixed"], f.stats["source"], f.stats["binSource"] = true, "daily + rt_k", "收盘补充 · 分证券"
	return &f
}

func closingQuotes(day string) (*dayData, error) {
	d, err := dayFor(day)
	if !closingObservation(day, nil) || err == nil && d.Summary["sampleOnly"] != true {
		return d, err
	}
	if err != nil {
		d = &dayData{Summary: obj{"sampleOnly": true, "error": err.Error()}, ByCode: map[string]int{}}
	}
	f, _ := latest()
	if f != nil && f.date == day && !f.replay {
		d = combineClosing(d, f)
	}
	if len(d.Rows) == 0 && err != nil {
		return nil, err
	}
	return d, nil
}
func combineClosing(d *dayData, f *frame) *dayData {
	out := &dayData{received: d.received, identity: d.identity, Rows: slices.Clip(d.Rows), ByCode: maps.Clone(d.ByCode), Summary: d.Summary, Pools: d.Pools}
	if out.ByCode == nil {
		out.ByCode = map[string]int{}
	}
	for _, q := range f.displayRows() {
		if _, ok := out.ByCode[q.Code]; ok || q.stamp == "" {
			continue
		}
		out.observedAt = f.at
		out.received = max(d.received, f.received)
		if len(d.Rows) == 0 {
			out.observedEnd = f.end
		}
		if f.suspended[q.Code] || d.identity != nil && d.identity.suspended[q.Code] {
			continue
		}
		out.ByCode[q.Code] = len(out.Rows)
		out.Rows = append(out.Rows, q)
	}
	return out
}
