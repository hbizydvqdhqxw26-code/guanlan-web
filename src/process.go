package main

import (
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"
)

func priceBands(day string) (table, error) {
	return memo("bands"+day, 20*time.Minute, func() (table, error) {
		bands, err := ts("stk_limit", params{"trade_date": day}, "ts_code,trade_date,pre_close,up_limit,down_limit", ttl(day))
		if err != nil {
			return table{}, err
		}
		return uniqueDayRows(bands, day, 5), nil
	})
}

// Resolve labels as of the preceding session. A listing without such a
// label remains a code. Names never decide eligibility in a replay.
func priorNames(prev string) map[string]string {
	names, _ := memo("historicalNames"+prev, time.Hour, func() (map[string]string, error) {
		t, e := ts("bak_basic", params{"trade_date": prev}, "ts_code,trade_date,name", ttl(prev))
		if e != nil {
			return nil, e
		}
		out := map[string]string{}
		for _, r := range t.Items {
			if r[1] != prev || !validCode.MatchString(str(r[0])) {
				return nil, fmt.Errorf("历史简称日期或代码不符")
			}
			out[str(r[0])] = str(r[2])
		}
		return out, nil
	})
	return names
}
func aShare(code string) bool {
	if !validCode.MatchString(code) {
		return false
	}
	switch code[7:] {
	case "SH":
		return code[0] == '6'
	case "SZ":
		return code[0] == '0' || code[0] == '3'
	case "BJ":
		return strings.HasPrefix(code, "92") || code[0] == '4' || code[0] == '8'
	}
	return false
}

type minutePoint struct {
	Code                string
	Close, High, Amount float64
	MissingAmount       bool `json:",omitempty"`
}
type processResult struct {
	Date                                         string
	Through                                      string
	Step, Requested, Returned, BarCount, Batches int
	Rows                                         []obj
	Last, Previous                               []minutePoint
	Missing                                      []string
	Partial                                      bool
}

func sessionKeys(step int, through string) []string {
	var keys []string
	for m := 570; m <= 900; m += step {
		if tradingMinute(m) && m != 780 && minuteLabel(m) <= through {
			keys = append(keys, minuteLabel(m))
		}
	}
	return keys
}

type minuteState struct {
	ref, up, down, high, amount float64
	missingAmount               bool
	prior                       int
}

const observationStep = 15

func validEnd(key, through string) bool {
	return slices.Contains(sessionKeys(observationStep, through), key)
}
func batchSize(slots int) int { return min(1000, 7900/slots) }

// Keep only the last completed in-session prefix. Starting with an empty
// prefix always works, and historical replays never consume a later prefix.
var prefix struct {
	sync.Mutex
	last processResult
}

func rebuild(day, prev, through string, step int, live bool) (processResult, error) {
	period := time.Duration(0)
	if day == today() {
		period = 5 * time.Minute
	}
	id := fmt.Sprintf("intraday-v8-%s-%d-%s", day, step, through)
	return memo(id, postTTL(day, 10*time.Minute), func() (processResult, error) {
		// An incomplete reconstruction is usable now, but must not become
		// a permanent day file or a prefix for the next observation.
		partial := errors.New("分钟局部覆盖")
		data, err := cached(id, period, func() (processResult, error) {
			bounds, _ := priceBands(day)
			cohort, _ := limitList(prev)
			var base processResult
			if live {
				prefix.Lock()
				if a := prefix.last; a.Date == day && a.Step == step && a.Through < through {
					base = a
				}
				prefix.Unlock()
			}
			r, err := marketProcess(day, through, step, bounds, cohort["zt"], live, base)
			if r.Partial && err == nil {
				return r, partial
			}
			if live && err == nil {
				prefix.Lock()
				if prefix.last.Date != day || prefix.last.Through < through {
					prefix.last = r
				}
				prefix.Unlock()
			}
			return r, err
		})
		if err == partial {
			return data, nil
		}
		return data, err
	})
}
func marketProcess(day, through string, step int, bands table, prior []poolRow, live bool, base processResult) (processResult, error) {
	slots := sessionKeys(step, through)
	u, err := identities(day)
	if err != nil {
		return processResult{}, err
	}
	u = u.withBands(bands)
	state := map[string]*minuteState{}
	var codes []string
	for _, r := range bands.Items {
		c := str(r[0])
		if r[1] != day {
			return processResult{}, fmt.Errorf("限价日不符")
		}
		if !u.listed[c] {
			continue
		}
		if state[c] != nil {
			return processResult{}, fmt.Errorf("限价重复 %s", c)
		}
		state[c] = &minuteState{ref: num(r[2]), up: num(r[3]), down: num(r[4])}
		codes = append(codes, c)
	}
	for c := range u.listed {
		if !u.suspended[c] && state[c] == nil {
			state[c] = &minuteState{}
			codes = append(codes, c)
		}
	}
	if len(codes) == 0 || len(slots) == 0 {
		return processResult{}, fmt.Errorf("交易时段或限价样本不足")
	}
	slices.Sort(codes)
	for _, r := range prior {
		if q := state[full(r.C)]; q != nil {
			q.prior = r.Lbc
		}
	}
	// Both 1000 instruments and 8000 records are hard server-side cutoffs.
	start := "09:00"
	if len(base.Last) > 0 {
		for _, pt := range base.Last {
			q := state[pt.Code]
			if q == nil {
				return processResult{}, fmt.Errorf("限价范围变更，请重新读取")
			}
			q.amount, q.high, q.missingAmount = pt.Amount, pt.High, pt.MissingAmount
		}
		slots = slots[slices.Index(slots, base.Through)+1:]
		start = slots[0]
	}
	size := batchSize(len(slots))
	batches := slices.Collect(slices.Chunk(codes, size))
	result := processResult{Rows: slices.Clone(base.Rows), BarCount: base.BarCount, Date: day, Through: through, Step: step, Requested: len(codes), Batches: len(batches)}
	result.Partial = u.directoryIncomplete || u.suspensionUnknown
	tables := make([]table, len(batches))
	errs := make([]error, len(batches))
	load := func(i int) {
		p := params{"ts_code": strings.Join(batches[i], ","), "freq": fmt.Sprint(step) + "min", "start_date": iso(day) + " " + start + ":00", "end_date": iso(day) + " " + through + ":00"}
		for attempt := 0; attempt < 2; attempt++ {
			tables[i], errs[i] = ts("stk_mins", p, "ts_code,trade_time,close,high,amount", ttl(day))
			var network *url.Error
			if !errors.As(errs[i], &network) {
				break
			}
		}
	}
	first := 0
	if live {
		// Test the actual requested session before fanning out. On many accounts
		// stk_mins is available only after close.
		load(0)
		if errs[0] != nil || !slices.ContainsFunc(tables[0].Items, func(x []any) bool { return strings.HasPrefix(str(x[1]), iso(day)) }) {
			if errs[0] != nil {
				return processResult{}, fmt.Errorf("当日批量分钟尚不可用 %s", strings.Split(errs[0].Error(), " map[")[0])
			}
			return processResult{}, fmt.Errorf("当日批量分钟尚不可用")
		}
		first++
	}
	for i := first; i < len(batches); i += 4 {
		var jobs []func()
		for j := i; j < min(i+4, len(batches)); j++ {
			jobs = append(jobs, func() { load(j) })
		}
		parallel(jobs...)
		for j := i; j < min(i+4, len(batches)); j++ {
			if errs[j] != nil {
				tables[j] = table{}
				result.Partial = true
			}
		}
	}
	duplicates := map[string]bool{}
	grid := map[string]map[string]minutePoint{}
	for _, k := range slots {
		grid[k] = map[string]minutePoint{}
	}
	for i, t := range tables {
		for _, bar := range t.Items {
			c, stamp := str(bar[0]), str(bar[1])
			_, inBatch := slices.BinarySearch(batches[i], c)
			if !inBatch || len(stamp) != 19 || stamp[:10] != iso(day) || stamp[16:] != ":00" {
				result.Partial = true
				continue
			}
			g := grid[stamp[11:16]]
			if g == nil || g[c].Code != "" {
				result.Partial = true
				if g != nil {
					duplicates[c] = true
				}
				continue
			}
			missingAmount := !numberPresent(bar[4]) || num(bar[4]) < 0
			if u.suspended[c] && (missingAmount || num(bar[4]) > 0) || (missingAmount || num(bar[4]) > 0) && (num(bar[2]) <= 0 || num(bar[3]) < num(bar[2])) {
				continue
			}
			if missingAmount {
				result.Partial = true
			}
			g[c] = minutePoint{Code: c, Close: num(bar[2]), High: num(bar[3]), Amount: num(bar[4]), MissingAmount: missingAmount}
			result.BarCount++
		}
		tables[i] = table{}
	}
	// A gap invalidates this symbol's cumulative path, not its peers.
	seen := map[string]int{}
	for _, g := range grid {
		for c := range g {
			seen[c]++
		}
	}
	for _, c := range codes {
		if seen[c] == len(slots) && !duplicates[c] {
			continue
		}
		if !u.suspended[c] {
			result.Partial = true
		}
		for _, g := range grid {
			if _, ok := g[c]; ok {
				delete(g, c)
				result.BarCount--
			}
		}
		delete(seen, c)
	}
	if len(slots) == 1 {
		result.Previous = base.Last
	}
	for pos, timeKey := range slots {
		size := len(prior)
		if prior == nil {
			size = -1
		}
		r := processMinute(timeKey, grid[timeKey], state, size)
		if pos == len(slots)-2 {
			for _, c := range codes {
				x, ok := grid[timeKey][c]
				if !ok {
					continue
				}
				x.Amount, x.MissingAmount = state[c].amount, state[c].missingAmount
				x.High = state[c].high
				result.Previous = append(result.Previous, x)
			}
		}
		if r != nil {
			result.Rows = append(result.Rows, r)
		}
	}
	result.Returned = len(seen)
	for _, c := range codes {
		if seen[c] == 0 {
			result.Missing = append(result.Missing, c)
			continue
		}
		if seen[c] != len(slots) {
			return processResult{}, fmt.Errorf("分钟缺口 %s 有 %d/%d 点", c, seen[c], len(slots))
		}
		b := grid[through][c]
		if b.Code == "" {
			return processResult{}, fmt.Errorf("缺截止分钟")
		}
		b.High = state[c].high
		b.Amount, b.MissingAmount = state[c].amount, state[c].missingAmount
		result.Last = append(result.Last, b)
	}
	if result.BarCount-base.BarCount != len(slots)*result.Returned || len(result.Rows) != len(slots)+len(base.Rows) {
		return processResult{}, fmt.Errorf("分钟存在缺口，不汇总")
	}
	if result.Returned == 0 || len(result.Rows) == 0 {
		return processResult{}, fmt.Errorf("分钟覆盖不足，不汇总")
	}
	return result, nil
}
func processMinute(key string, g map[string]minutePoint, state map[string]*minuteState, prior int) obj {
	var rows []quote
	var sum float64
	denom, touch, atUp, atDown, yCount, yUp, high := 0, 0, 0, 0, 0, 0, 0
	sets := map[string][]string{"atUp": {}, "atDown": {}, "touched": {}, "offHigh": {}, "priorMatched": {}}
	detail := map[string]obj{}
	for c, b := range g {
		q := state[c]
		// A missing interval makes only the cumulative value unknown.
		q.missingAmount = q.missingAmount || b.MissingAmount
		if q.missingAmount {
			q.amount = 0
		} else {
			q.amount += b.Amount
		}
		q.high = max(q.high, b.High)
		if q.amount <= 0 && !q.missingAmount || b.Close <= 0 {
			continue
		}
		if q.ref <= 0 {
			rows = append(rows, quote{NoPct: true, Amount: q.amount})
			continue
		}
		pct := round(100*(b.Close/q.ref-1), 4)
		rows = append(rows, quote{Pct: pct})
		if q.up <= q.ref || q.down >= q.ref || q.down <= 0 || b.High < b.Close || q.high > q.up || b.Close < q.down {
			continue
		}
		denom++
		if q.high == q.up || b.Close == q.down || q.prior > 0 {
			detail[c] = obj{"pct": pct, "close": b.Close}
			if !q.missingAmount {
				detail[c]["amount"] = round(q.amount, 0)
			}
		}
		if q.high == q.up {
			touch++
			sets["touched"] = append(sets["touched"], c)
			if b.Close < q.up {
				sets["offHigh"] = append(sets["offHigh"], c)
			}
		}
		if b.Close == q.up {
			atUp++
			high = max(high, q.prior+1)
			sets["atUp"] = append(sets["atUp"], c)
		}
		if b.Close == q.down {
			atDown++
			sets["atDown"] = append(sets["atDown"], c)
		}
		if q.prior > 0 {
			sum += pct
			yCount++
			sets["priorMatched"] = append(sets["priorMatched"], c)
			if b.Close == q.up {
				yUp++
			}
		}
	}
	if len(rows) == 0 {
		return nil
	}
	m := summarize(rows)
	r := obj{"time": key, "up": m["up"], "flat": m["flat"], "down": m["down"], "median": m["median"], "total": m["total"], "bandTotal": denom, "received": len(g), "priorMatched": yCount, "prior": prior, "members": sets}
	r["detail"] = detail
	for _, list := range sets {
		slices.Sort(list)
	}
	if denom > 0 {
		r["atUp"] = atUp
		r["atDown"] = atDown
		r["touched"] = touch
		r["offHigh"] = touch - atUp
		if touch > 0 {
			r["atLimitPct"] = round(100*float64(atUp)/float64(touch), 2)
		}
		r["height"] = high
	}
	if yCount > 0 {
		r["premium"] = round(sum/float64(yCount), 2)
		r["promotion"] = round(float64(yUp)*100/float64(yCount), 2)
	}
	if prior < 0 {
		delete(r, "prior")
		delete(r, "priorMatched")
		delete(r, "height")
		delete(sets, "priorMatched")
	}
	return r
}
