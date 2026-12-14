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
		seen := map[string]bool{}
		for _, r := range prior {
			seen[str(r["code"])] = true
		}
		for _, r := range p.Prior {
			top = max(top, r.Lbc+1)
			if !seen[full(r.C)] {
				absent[r.Lbc+1]++
				missing = append(missing, obj{"code": full(r.C), "name": r.N, "level": r.Lbc})
			}
		}
		s["excluded"] = missing
		s["priorTotal"] = len(p.Prior)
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
		if all.priced > 0 {
			s["losses"] = losses
			s["premium"] = round(all.sum/float64(all.priced), 2)
			s["premiumBase"] = all.priced
		}
		if all.base > 0 {
			s["advanced"], s["promotionBase"] = all.pass, all.base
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
	observed             []obj
	identity             *universe
	limits               map[string][2]float64
	coverage             coverage
	shares               map[string]equity
	st, suspended        map[string]bool
	stPartial            bool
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
	if a == nil || b == nil || str(a[1])[:16] != str(b[1])[:16] {
		return nil
	}
	hhmm := str(a[1])[11:16]
	if hhmm < "09:30" || hhmm > "15:00" || hhmm > "11:30" && hhmm < "13:01" {
		return nil
	}
	return obj{"time": hhmm, "shAt": str(a[1])[11:], "szAt": str(b[1])[11:], "today": round(num(a[4])+num(b[4]), 0)}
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
		q := quote{stamp: stamp[11:], Code: str(r[0]), Name: str(r[1]), Open: num(r[4]), High: num(r[5]), Low: num(r[6]), Close: num(r[7]), Vol: studies.Hands(num(r[8])), Shares: num(r[8]), Amount: num(r[9])}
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
func dailyLimits(day string, bounds table) map[string][2]float64 {
	limits := make(map[string][2]float64, len(bounds.Items))
	for _, r := range bounds.Items {
		if up, down := limitPrices(r); r[1] == day && up > 0 {
			limits[str(r[0])] = [2]float64{up, down}
		}
	}
	return limits
}

// Today's intraday streak can only use the previous published closing pool.
func (f *frame) enrich(prior []poolRow, bounds table) {
	f.banded = map[string]bool{}
	f.limits = dailyLimits(f.date, bounds)
	p := poolSet{Rows: map[string][]poolRow{}, Estimated: true, decided: f.banded}
	prev := map[string]int{}
	for _, r := range prior {
		prev[full(r.C)] = r.Lbc
	}
	pct := map[string]float64{}
	for i := range f.rows {
		q := &f.rows[i]
		if !q.NoPct {
			pct[q.Code] = q.Pct
		}
		b := f.limits[q.Code]
		known, touched, upper, lower := priceState(q.Close, q.High, b[0], b[1])
		if known && (f.replay || !f.st[q.Code]) {
			f.limitCoverage++
			f.banded[q.Code] = true
			switch {
			case upper:
				q.Pool = "zt"
				if prior != nil {
					q.Level = prev[q.Code] + 1
				}
			case lower:
				q.Pool = "dt"
				if touched {
					p.Rows["zb"] = append(p.Rows["zb"], poolRow{NoPct: q.NoPct, C: q.Code[:6], N: q.Name, Zdp: q.Pct})
				}
			case touched:
				q.Pool = "zb"
			}
			if q.Pool != "" {
				p.Rows[q.Pool] = append(p.Rows[q.Pool], poolRow{NoPct: q.NoPct, C: q.Code[:6], N: q.Name, Zdp: q.Pct, Lbc: q.Level})
			}
		}
		if known {
			q.classifyBin(q.Pool == "zt", q.Pool == "dt")
		}
	}
	if f.limitCoverage > 0 {
		for _, k := range []string{"zt", "dt", "zb"} {
			if p.Rows[k] == nil {
				p.Rows[k] = []poolRow{}
			}
		}
	}
	attachPrior(&p, prior, pct)
	markMissing(&p)
	f.sent = poolSummary(f.date, p)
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
			if k != "yzt" || r["pct"] != nil && r["level"].(int) > 0 {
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
		a, e := rebuild(day, prev, until, observationStep, day == today())
		if e != nil {
			return nil, e
		}
		if len(a.Last) == 0 {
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
		f := &frame{identity: u, date: day, total: a.Requested, replay: true, start: "09:30:00", end: until + ":00", at: iso(day) + " " + until + ":00"}
		for _, x := range a.Last {
			if x.Amount <= 0 && !x.MissingAmount || x.Close <= 0 {
				continue
			}
			q := quote{Code: x.Code, Name: names[x.Code], Close: x.Close, High: x.High, Open: x.Open, Low: x.Low, Amount: x.Amount, rawMinute: a.RawTimes[x.Code]}
			if !x.MissingVolume && x.Shares > 0 {
				q.Shares, q.Vol = x.Shares, studies.Hands(x.Shares)
				q.VWAP, _ = studies.TradeAverage(q.Amount, q.Shares)
			}
			q.basis(u, nil, false)
			f.rows = append(f.rows, q)
		}
		f.enrich(prior["zt"], t)
		if priorErr != nil && prior != nil {
			f.sent["sampleOnly"], f.sent["priorError"] = true, priorErr.Error()
		}
		if len(f.rows) < len(u.listed)-len(u.suspended) || u.directoryIncomplete || u.suspensionUnknown || until == "15:00" && a.Partial {
			f.stats["sampleOnly"] = true
			f.stats["coverage"] = coverage{Listed: len(u.listed), Expected: len(u.listed) - len(u.suspended), Suspended: len(u.suspended), Returned: a.Returned, Valid: len(f.rows), DirectoryIncomplete: u.directoryIncomplete, SuspensionUnknown: u.suspensionUnknown, State: "partial"}
			f.sent["sampleOnly"] = true
		}
		f.sample = takeSample(f)
		if n := len(a.Rows); n > 1 && len(a.Previous) > 0 {
			k := str(a.Rows[n-2]["time"]) + ":00"
			if clockSec(f.end)-clockSec(k) == 900 {
				f.base = &sample{k, num(a.Rows[n-2]["median"]), map[string]tick{}}
				for _, b := range a.Previous {
					if ref, _ := reference(nil, false, u.refs[b.Code]); (b.Amount > 0 || b.MissingAmount) && b.Close > 0 && ref > 0 {
						f.base.rows[b.Code] = tick{sec: clockSec(k), pct: pct(b.Close, ref), amount: b.Amount}
					}
				}
			}
		}
		f.stats["source"] = "Tushare stk_mins × stk_limit · 含 ST，简称取上日 bak_basic"
		delete(f.stats, "above")
		f.sent["source"] = "分钟末价格 × 当日限价 · 含 ST · 连板基数取昨日正式池（不含 ST）"
		f.index = replayIndices(day, prev, until)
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
			close := num(rows[until]["close"])
			if err == nil && close > 0 {
				x["close"], x["time"] = close, until
				if ref > 0 {
					x["pct"] = pct(close, ref)
				}
			} else if err != nil {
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
	live := explicit || currentFeed(dates, day, p)
	if !explicit && live && closingObservation(day, p) {
		// Count only daily rows in the closing sample. Unmatched ticks
		// remain available by symbol, outside the market denominator.
		_, err := dayFor(day)
		live = err != nil
	}
	indexSource := "Tushare index_daily"
	switch {
	case replay:
		if !validEnd(p.Get("until"), until) {
			return nil, fmt.Errorf("请选择已结束的十五分钟时点")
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
		if e != nil {
			return nil, e
		}
		if f.date != day {
			return nil, fmt.Errorf("%s 当日快照未到，最新报价日为 %s", day, f.date)
		}
		day = f.date
		until = min(cutoff(day, now()), f.end[:5])
		if until > "11:30" && until < "13:01" {
			until = "11:30"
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
		f = &frame{date: day, rows: d.Rows, stats: d.Summary, sent: sentimentSummary(day), total: d.Summary["coverage"].(coverage).Listed}
	}
	if g := p.Get("group"); g != "" {
		if live && p.Get("asof") != f.at {
			return nil, fmt.Errorf("快照已更新，请刷新后再查看对应样本")
		}
		if g == "above" && f.stats["abovePct"] == nil {
			return nil, fmt.Errorf("缺有效成交均价")
		}
		list, e := f.members(g)
		if e != nil {
			return nil, e
		}
		return obj{"date": day, "group": g, "cutoff": until, "rows": list, "at": f.at}, nil
	}
	prev := previousDay(dates, day)
	if prev == "" {
		return nil, fmt.Errorf("缺上个交易日")
	}
	index := f.index
	if !live && !replay {
		index = marketIndices(day)
	}
	aligned := make([]obj, 0, len(indices))
	for i, info := range indices {
		if live && i == 4 {
			continue
		}
		x := obj{"name": info[1], "code": info[0]}
		for _, a := range index {
			if a["code"] == info[0] {
				for k, v := range a {
					x[k] = v
				}
			}
		}
		if covers(f.stats, "total") && x["pct"] != nil && f.stats["median"] != nil && (!live || strings.HasPrefix(str(x["time"]), f.end[:5])) {
			x["gap"] = round(num(x["pct"])-num(f.stats["median"]), 2)
			x["opposite"] = num(x["pct"])*num(f.stats["median"]) < 0
		}
		aligned = append(aligned, x)
	}
	index = aligned
	result := obj{"date": day, "live": live, "indexSource": indexSource, "replay": replay, "phase": phase, "cutoff": until, "estimated": live || replay, "sampleOnly": f.stats["sampleOnly"] == true, "previous": prev, "market": f.stats, "emotion": f.sent, "indices": index, "universe": f.total, "requested": now().Format(time.DateTime)}
	result["stage"] = stage
	if !replay && phase == "已收盘" && live {
		if f.start < "15:00:00" {
			result["sampleOnly"] = true
			market := maps.Clone(f.stats)
			market["sampleOnly"], market["beforeClose"] = true, true
			result["market"] = market
		}
		// The last quote and the closing pools are independent observations.
		if pools := sentimentSummary(day); len(pools["missing"].([]string)) < 4 {
			result["emotion"] = pools
			result["estimated"] = false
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
			for _, k := range []string{"name", "code", "close", "pct", "gap", "time", "opposite"} {
				if x[k] != nil {
					item[k] = x[k]
				}
			}
			trimmed = append(trimmed, item)
		}
		result["indices"] = trimmed
	}
	if replay {
		result["at"], result["limitCoverage"] = f.at, f.limitCoverage
	}
	if live {
		if f.turnover != nil {
			result["turnover"] = f.turnover
		}
		result["start"], result["end"], result["at"], result["limitCoverage"] = f.start, f.end, f.at, f.limitCoverage
		result["feed"] = feedStatus()
		result["observed"] = f.observed
		result["current"] = day == today() && sourceClock(day, iso(day)+" "+f.end, phase, now()) && (result["feed"].(obj)["sampleAt"] == f.at && result["feed"].(obj)["sampleReceived"] == true || result["feed"].(obj)["stale"] != true && result["feed"].(obj)["at"] == f.at)
	}
	return result, nil
}

// Explicit cutoffs are always historical, including an earlier point today.
func currentFeed(dates []string, day string, p url.Values) bool {
	if p.Has("until") || day != today() || day != dates[0] {
		return false
	}
	if p.Get("asof") != "" || cutoff(day, now()) < "15:00" {
		return true
	}
	// Closing coverage and the availability of any one stock are independent.
	if f, e := frameAt(""); e == nil && f.date == day {
		_, cv, err := observedDaily(day)
		return err != nil || cv.err() != nil
	}
	return false
}

func symbolFeed(dates []string, day, code string, p url.Values) bool {
	return currentFeed(dates, day, p) && (!closingObservation(day, p) || benchmarkCode(code) || dailyRecord(day, code) == nil)
}

func closingObservation(day string, p url.Values) bool {
	return !p.Has("until") && !p.Has("asof") && day == today() && cutoff(day, now()) == "15:00"
}

// Only use these rows for individual lookups. They may have different
// source times and must never enter the market summary or its drilldowns.
func closingQuotes(day string) (*dayData, error) {
	d, err := dayFor(day)
	if !closingObservation(day, nil) || err == nil && d.Summary["sampleOnly"] != true {
		return d, err
	}
	if err != nil {
		d = &dayData{Summary: obj{"sampleOnly": true, "error": err.Error()}, ByCode: map[string]int{}}
	}
	out := &dayData{identity: d.identity, Rows: slices.Clip(d.Rows), ByCode: maps.Clone(d.ByCode), Summary: d.Summary, Pools: d.Pools}
	partial, _ := frameAt("")
	complete, _ := latest()
	for _, f := range []*frame{partial, complete} {
		if f == nil || f.date != day || f.replay {
			continue
		}
		for _, q := range f.rows {
			if _, ok := out.ByCode[q.Code]; ok || q.stamp == "" {
				continue
			}
			out.ByCode[q.Code] = len(out.Rows)
			out.Rows = append(out.Rows, q)
		}
	}
	if len(out.Rows) == 0 && err != nil {
		return nil, err
	}
	return out, nil
}
