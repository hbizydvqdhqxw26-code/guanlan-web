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
	id := fmt.Sprintf("intraday-v9-%s-%d-%s", day, step, through)
	return memo(id, postTTL(day, 10*time.Minute), func() (processResult, error) {
		// An incomplete reconstruction is usable now, but must not become
		// a permanent day file or a prefix for the next observation.
		partial := errors.New("分钟局部覆盖")
		data, err := cached(id, period, func() (processResult, error) {
			bounds, _ := priceBands(day)
			cohort, priorErr := limitList(prev)
			var base processResult
			if live {
				prefix.Lock()
				if a := prefix.last; a.Date == day && a.Step == step && a.Through < through {
					base = a
				}
				prefix.Unlock()
			}
			r, err := marketProcess(day, through, step, bounds, cohort["zt"], live, base)
			if err == nil && priorErr != nil && cohort != nil {
				for _, row := range r.Rows[len(base.Rows):] {
					row["priorError"] = priorErr.Error()
				}
				r.Partial = true
			}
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
	for code := range u.listed {
		state[code] = &minuteState{}
		codes = append(codes, code)
	}
	for _, row := range bands.Items {
		if q := state[str(row[0])]; q != nil {
			q.ref, q.up, q.down = num(row[2]), num(row[3]), num(row[4])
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
				continue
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
	for i := 0; i < len(batches); i += 4 {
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
			if len(bar) != 5 {
				result.Partial = true
				continue
			}
			c, stamp := str(bar[0]), str(bar[1])
			_, inBatch := slices.BinarySearch(batches[i], c)
			if !inBatch || len(stamp) != 19 || stamp[:10] != iso(day) || stamp[16:] != ":00" {
				result.Partial = true
				continue
			}
			g := grid[stamp[11:16]]
			id := c + stamp
			if g == nil || duplicates[id] {
				result.Partial = true
				continue
			}
			if _, exists := g[c]; exists {
				duplicates[id] = true
				delete(g, c)
				result.BarCount--
				result.Partial = true
				continue
			}
			missingAmount := !numberPresent(bar[4]) || num(bar[4]) < 0
			if (missingAmount || num(bar[4]) > 0) && (u.suspended[c] || num(bar[2]) <= 0) {
				result.Partial = true
				continue
			}
			g[c] = minutePoint{Code: c, Close: num(bar[2]), High: num(bar[3]), Amount: num(bar[4]), MissingAmount: missingAmount}
			result.BarCount++
		}
		tables[i] = table{}
	}
	if len(slots) == 1 {
		result.Previous = base.Last
	}
	for pos, timeKey := range slots {
		for _, code := range codes {
			if _, ok := grid[timeKey][code]; !ok && !u.suspended[code] {
				state[code].missingAmount = true
				result.Partial = true
			}
		}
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
			if len(grid[timeKey]) < len(codes) {
				r["sampleOnly"], r["expected"] = true, len(codes)
			}
			result.Rows = append(result.Rows, r)
		}
	}
	for _, code := range codes {
		point, ok := grid[through][code]
		if !ok {
			result.Missing = append(result.Missing, code)
			continue
		}
		point.High = state[code].high
		point.Amount, point.MissingAmount = state[code].amount, state[code].missingAmount
		result.Last = append(result.Last, point)
	}
	result.Returned = len(result.Last)
	if len(result.Rows) == 0 {
		return processResult{}, fmt.Errorf("分钟覆盖不足，不汇总")
	}
	return result, nil
}
func processMinute(key string, g map[string]minutePoint, state map[string]*minuteState, prior int) obj {
	var rows []quote
	var sum float64
	denom, touch, atUp, atDown, yCount, yUp, high, candidates := 0, 0, 0, 0, 0, 0, 0, 0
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
		if b.Amount > 0 || b.MissingAmount {
			q.high = max(q.high, b.High, b.Close)
		}
		if q.amount <= 0 && !q.missingAmount || b.Close <= 0 {
			continue
		}
		row := quote{NoPct: q.ref <= 0, Amount: q.amount}
		if !row.NoPct {
			row.Pct = round(100*(b.Close/q.ref-1), 4)
		}
		rows = append(rows, row)
		if q.prior > 0 && !row.NoPct {
			sum += row.Pct
			yCount++
			sets["priorMatched"] = append(sets["priorMatched"], c)
		}
		banded := q.up > q.down && q.down > 0 && b.Close >= q.down && b.Close <= q.up && q.high <= q.up
		if q.prior > 0 || banded && (q.high == q.up || b.Close == q.up || b.Close == q.down) {
			detail[c] = obj{"close": b.Close}
			if !row.NoPct {
				detail[c]["pct"] = row.Pct
			}
			if !q.missingAmount {
				detail[c]["amount"] = round(q.amount, 0)
			}
		}
		if !banded {
			continue
		}
		denom++
		if q.high == q.up || b.Close == q.up {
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
			candidates++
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
	}
	if candidates > 0 {
		if candidates != yCount {
			r["promotionBase"] = candidates
		}
		r["promotion"] = round(float64(yUp)*100/float64(candidates), 2)
	}
	if prior < 0 {
		delete(r, "prior")
		delete(r, "priorMatched")
		delete(r, "height")
		delete(sets, "priorMatched")
	}
	return r
}
