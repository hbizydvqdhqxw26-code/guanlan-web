package main

import (
	"errors"
	"fmt"
	"slices"
	"strings"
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

// Explicit no-limit sentinel pairs from the three exchange feeds.
// A missing or malformed limit row does not establish an unbounded session.
func unbounded(row []any) bool {
	if len(row) != 5 || !numberPresent(row[3]) || !numberPresent(row[4]) {
		return false
	}
	up, down := num(row[3]), num(row[4])
	return (up == 999999.999 || up == 99999.999) && down == 0.01 || up == 99999.99 && down == 0
}

// Only unadjusted observations use the day's published stk_limit pair.
// An unbounded session has no price at which a hit can be inferred.
func limitPrices(row []any) (up, down float64) {
	up, down = num(row[3]), num(row[4])
	if !(up > down && down > 0) || unbounded(row) {
		return 0, 0
	}
	return up, down
}

// Missing high is not evidence against a hit. A confirmed hit survives a
// missing current price, but "opened" needs a current price as well.
type priceEvent struct{ upper, lower, touched, opened any }

func (q quote) events(up, down float64, free bool) priceEvent {
	if free {
		return priceEvent{false, false, false, false}
	}
	peak := max(q.seenHigh, q.High, q.Close)
	if !(up > down && down > 0) || peak > up || q.Close > 0 && q.Close < down || q.High > 0 && q.High < down {
		return priceEvent{}
	}
	var e priceEvent
	if peak == up {
		e.touched = true
	} else if q.High > 0 && q.High >= max(q.Close, q.seenHigh) && !q.retained {
		e.touched = false
	}
	if q.Close > 0 && !q.retained {
		e.upper, e.lower = q.Close == up, q.Close == down
		if e.touched != nil {
			e.opened = e.touched == true && e.upper != true
		}
	}
	return e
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
	average                                                            float64 // derived once on the immutable minute prefix
	Code                                                               string
	Close, High, Amount                                                float64
	Open, Low, Shares                                                  float64
	MissingAmount, MissingVolume, MissingOpen, MissingLow, MissingHigh bool `json:",omitempty"`
}
type processResult struct {
	Received                                     string `json:",omitempty"`
	Date                                         string
	Through                                      string
	Step, Requested, Returned, BarCount, Batches int
	Rows                                         []obj
	Last, Previous                               []minutePoint
	RawTimes                                     map[string]string `json:",omitempty"`
	Partial                                      bool
}

func sessionKeys(step int, through string) []string {
	var keys []string
	if step <= 0 {
		return nil
	}
	for _, bounds := range [][2]int{{570, 690}, {780 + step, 900}} {
		for m := bounds[0]; m <= bounds[1]; m += step {
			clock := minuteLabel(m)
			if clock > through {
				return keys
			}
			keys = append(keys, clock)
		}
	}
	return keys
}

type minuteState struct {
	ref, up, down, high, amount                                              float64
	open, low, shares, last                                                  float64
	missingAmount, missingVolume, missingOpen, missingLow, missingHigh, free bool
	prior                                                                    int
}

const observationStep = 15

var errNoReplay = errors.New("缺少全市场分钟")

func validEnd(key, through string) bool {
	_, err := time.Parse("15:04", key)
	return err == nil && len(key) == 5 && key >= "09:30" && key <= "15:00" && key <= through
}

// A cutoff is a ceiling, even during a pause. Native bar labels have
// their own cadence; the last completed market interval may be earlier.
func replayCeiling(day string) string {
	at := now()
	if day == at.Format("20060102") {
		return min("15:00", at.Format("15:04"))
	}
	return "15:00"
}
func batchSize(slots int) int { return min(1000, 7900/slots) }

func processKey(day, through string, step int) string {
	// v14 carries separate evidence of a high and its interval coverage.
	return fmt.Sprintf("intraday-v14-%s-%d-%s", day, step, through)
}

func rebuild(day, prev, through string, step int) (processResult, error) {
	keys := sessionKeys(step, through)
	if len(keys) == 0 {
		return processResult{}, errNoReplay
	}
	through = keys[len(keys)-1]
	return memo(processKey(day, through, step), 30*time.Second, func() (processResult, error) {
		bounds, _ := priceBands(day)
		cohort, priorErr := limitList(prev)
		r, err := marketProcess(day, through, step, bounds, cohort["zt"])
		if err == nil && priorErr != nil && cohort != nil {
			for _, row := range r.Rows {
				row["priorError"] = priorErr.Error()
			}
			r.Partial = true
		}
		return r, err
	})
}
func stockMinutes(codes []string, day string, step int) []minuteKey {
	keys := make([]minuteKey, len(codes))
	for i, code := range codes {
		keys[i] = minuteKey{code, day, fmt.Sprint(step), false}
	}
	return keys
}
func marketProcess(day, through string, step int, bands table, prior []poolRow) (processResult, error) {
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
			q.ref, _ = reference(nil, false, u.refs[str(row[0])])
			q.up, q.down = limitPrices(row)
			q.free = unbounded(row)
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
	size := batchSize(len(slots))
	batches := slices.Collect(slices.Chunk(codes, size))
	result := processResult{Date: day, Through: through, Step: step, Requested: len(codes), Batches: len(batches)}
	result.Partial = u.directoryIncomplete || u.suspensionUnknown
	data := make([][]*minuteDay, len(batches))
	incomplete := make([]bool, len(batches))
	errs := make([]error, len(batches))
	load := func(i int) {
		keys := stockMinutes(batches[i], day, step)
		data[i], incomplete[i], errs[i] = readMinuteAssets(keys, minuteRead{from: "09:00", through: through, batch: true})
	}
	for i := 0; i < len(batches); i += 4 {
		var jobs []func()
		for j := i; j < min(i+4, len(batches)); j++ {
			jobs = append(jobs, func() { load(j) })
		}
		parallel(jobs...)
		for j := i; j < min(i+4, len(batches)); j++ {
			if errs[j] != nil || incomplete[j] {
				result.Partial = true
			}
		}
	}
	// The asset already resolved identity, ordering, duplicate bars and
	// cumulative coverage. Replay only selects the requested market cut.
	receivedAt := map[string]string{}
	grid := map[string]map[string]minutePoint{}
	for _, clock := range slots {
		grid[clock] = map[string]minutePoint{}
	}
	for i, batch := range batches {
		for j, k := range stockMinutes(batch, day, step) {
			t, _ := k.view(data[i][j], through)
			for _, bar := range t.Items {
				clock := str(bar[1])[11:16]
				if u.suspended[k.code] && !readMinutePoint(bar).zero() {
					result.Partial = true
					continue
				}
				grid[clock][k.code] = t.totals[clock]
				raw := clock
				if tag := t.rawTimes[str(bar[1])]; len(tag) >= 16 {
					raw = tag[11:16]
				}
				receivedAt[clock] = max(receivedAt[clock], data[i][j].Bars[raw].Received)
				result.BarCount++
			}
		}
	}
	if step == observationStep && through == "15:00" {
		receivedAt[through] = max(receivedAt[through], result.mergeBJClose(codes, grid[through], u.suspended))
	}
	// Only actual intervals produce observations. A missing bar makes
	// cumulative fields unknown, but does not erase a preceding price.
	lastSeen := map[string]string{}
	for _, timeKey := range slots {
		g := grid[timeKey]
		received := len(g)
		missing := false
		for _, c := range codes {
			if _, ok := g[c]; ok {
				lastSeen[c] = timeKey
			} else if !u.suspended[c] {
				state[c].gap()
				missing = true
			}
		}
		result.Partial = result.Partial || missing
		if received == 0 {
			continue
		}
		size := len(prior)
		if prior == nil {
			size = -1
		}
		r := processMinute(timeKey, g, state, size)
		if r == nil {
			continue
		}
		expected := len(codes) - len(u.suspended)
		if result.Partial {
			r["sampleOnly"], r["expected"] = true, expected
		}
		result.Received = max(result.Received, receivedAt[timeKey])
		r["marketAt"], r["acquiredAt"] = iso(day)+" "+timeKey+":00", receivedAt[timeKey]
		result.Rows = append(result.Rows, r)
		result.Previous, result.Last = result.Last, make([]minutePoint, 0, len(codes))
		for _, c := range codes {
			if lastSeen[c] != "" {
				result.Last = append(result.Last, state[c].point(c))
			}
		}
	}
	result.Returned = len(grid[through])
	if len(result.Rows) > 0 {
		end := str(result.Rows[len(result.Rows)-1]["time"])
		for c, k := range lastSeen {
			if k < end && state[c].last > 0 {
				if result.RawTimes == nil {
					result.RawTimes = map[string]string{}
				}
				result.RawTimes[c] = iso(day) + " " + k + ":00"
			}
		}
	}
	if len(result.Rows) == 0 {
		empty, failed := 0, 0
		for _, e := range errs {
			if e == nil {
				continue
			}
			if strings.Contains(e.Error(), "暂无记录") {
				empty++
			} else {
				failed++
			}
		}
		if empty == len(batches) {
			return processResult{}, fmt.Errorf("%s %w · stk_mins %d 批均为空", through, errNoReplay, empty)
		}
		return processResult{}, fmt.Errorf("%s 市场回放无可用行情 · stk_mins %d 批，空 %d，失败 %d", through, len(batches), empty, failed)
	}
	return result, nil
}

func readMinutePoint(bar []any) minutePoint {
	return minutePoint{Code: str(bar[0]), Open: num(bar[2]), High: num(bar[3]), Low: num(bar[4]), Close: num(bar[5]), Shares: num(bar[6]), Amount: num(bar[7]),
		MissingVolume: !numberPresent(bar[6]) || num(bar[6]) < 0, MissingAmount: !numberPresent(bar[7]) || num(bar[7]) < 0}
}

// The 15:00 quarter-hour bar already contains regular trades. Only the
// separately timestamped auction can extend it, never a whole later bar.
func (r *processResult) mergeBJClose(codes []string, last map[string]minutePoint, suspended map[string]bool) string {
	received := ""
	var eligible []string
	for _, code := range codes {
		if _, ok := last[code]; !ok || suspended[code] || r.RawTimes[code] != "" {
			continue
		}
		if minuteEnd("stk_mins", code, "1", r.Through) != r.Through {
			eligible = append(eligible, code)
		}
	}
	start := iso(r.Date) + " " + r.Through + ":00"
	for batch := range slices.Chunk(eligible, batchSize(2)) {
		end := iso(r.Date) + " " + minuteEnd("stk_mins", batch[0], "1", r.Through) + ":00"
		r.Batches++
		keys := stockMinutes(batch, r.Date, 1)
		assets, partial, err := readMinuteAssets(keys, minuteRead{from: r.Through, through: r.Through, batch: true})
		if err != nil || partial {
			r.Partial = true
		}
		byCode := map[string][][]any{}
		for i, asset := range assets {
			for _, clock := range []string{r.Through, "15:01"} {
				if v, ok := asset.Bars[clock]; ok {
					byCode[batch[i]] = append(byCode[batch[i]], v.Row)
				}
			}
		}
		for i, code := range batch {
			tail, ok := bjClosingTrade(code, start, end, byCode[code])
			if !ok {
				r.Partial = true
				continue
			}
			received = max(received, assets[i].Bars[r.Through].Received, assets[i].Bars["15:01"].Received)
			if tail == nil {
				continue
			}
			var merged minuteState
			merged.resume(last[code])
			merged.accumulate(readMinutePoint(tail))
			last[code] = merged.point(code)
			if r.RawTimes == nil {
				r.RawTimes = map[string]string{}
			}
			r.RawTimes[code] = end
		}
	}
	return received
}

// A confirmed empty tail (nil, true) differs from missing or ambiguous data.
// Require the chart's mapping and a unique, empty 15:00 one-minute placeholder.
func bjClosingTrade(code, start, end string, rows [][]any) ([]any, bool) {
	if len(rows) != 2 {
		return nil, false
	}
	first, next := rows[0], rows[1]
	if first[1] == end {
		first, next = next, first
	}
	if first[1] != start || next[1] != end || !numberPresent(next[6]) || !numberPresent(next[7]) {
		return nil, false
	}
	if next[6] == 0.0 && next[7] == 0.0 {
		return nil, true
	}
	if first[6] != 0.0 || first[7] != 0.0 || num(next[7]) <= 0 || !validPrice(next[2], next[3], next[4], next[5]) {
		return nil, false
	}
	regular, labels := regularMinutes("stk_mins", code, "1", table{Items: rows})
	if len(regular.Items) != 1 || labels[start] != end {
		return nil, false
	}
	return regular.Items[0], true
}

func (b minutePoint) zero() bool {
	// A carried price on an explicitly empty interval is not a new trade.
	return b.Amount <= 0 && b.Shares <= 0 && !b.MissingAmount && !b.MissingVolume
}

func (q *minuteState) resume(pt minutePoint) {
	q.missingHigh = pt.MissingHigh
	q.amount, q.high, q.open, q.low, q.shares, q.last = pt.Amount, pt.High, pt.Open, pt.Low, pt.Shares, pt.Close
	q.missingAmount, q.missingVolume, q.missingOpen, q.missingLow = pt.MissingAmount, pt.MissingVolume, pt.MissingOpen, pt.MissingLow
}

func (q *minuteState) point(code string) minutePoint {
	return minutePoint{Code: code, Close: q.last, High: q.high, Open: q.open, Low: q.low, Amount: q.amount, Shares: q.shares,
		MissingHigh: q.missingHigh, MissingAmount: q.missingAmount, MissingVolume: q.missingVolume, MissingOpen: q.missingOpen, MissingLow: q.missingLow}
}

func (q *minuteState) gap() {
	q.missingHigh = true
	q.missingVolume, q.missingAmount, q.missingLow = true, true, true
	q.amount, q.shares, q.low = 0, 0, 0
	if q.open == 0 {
		q.missingOpen = true
	}
}

func (q *minuteState) accumulate(b minutePoint) {
	if b.zero() {
		return
	}
	if !b.MissingVolume && b.Shares == 0 && b.MissingAmount {
		q.missingAmount = true
		q.amount = 0
		return
	}
	if q.open == 0 && !q.missingOpen {
		if b.Open > 0 {
			q.open = b.Open
		} else {
			q.missingOpen = true
		}
	}
	if b.Low <= 0 {
		q.missingLow = true
		q.low = 0
	}
	if !q.missingLow && (q.low == 0 || b.Low < q.low) {
		q.low = b.Low
	}
	if b.Close > 0 {
		q.last = b.Close
	}
	if b.MissingHigh || b.High <= 0 || b.High < max(b.Close, b.Open) {
		q.missingHigh = true
	}
	q.high = max(q.high, b.High, b.Close, b.Open)
	q.missingAmount = q.missingAmount || b.MissingAmount || b.Amount == 0 && b.Shares > 0
	if q.missingAmount {
		q.amount = 0
	} else {
		q.amount += b.Amount
	}
	q.missingVolume = q.missingVolume || b.MissingVolume || b.Shares == 0 && b.Amount > 0
	if q.missingVolume {
		q.shares = 0
	} else {
		q.shares += b.Shares
	}
}

func (p minutePoint) prices() quote {
	q := quote{Code: p.Code, Close: p.Close, Open: p.Open, Low: p.Low, seenHigh: p.High, Amount: p.Amount}
	if !p.MissingHigh {
		q.High = p.High
	}
	return q
}

func processMinute(key string, g map[string]minutePoint, state map[string]*minuteState, prior int) obj {
	var rows []quote
	var sum float64
	knownTouch := 0
	denom, touch, atUp, atDown, yCount, yUp, high, candidates := 0, 0, 0, 0, 0, 0, 0, 0
	for c, q := range state {
		b, ok := g[c]
		if ok {
			q.resume(b)
		}
		b.Close = q.last
		if q.amount <= 0 && !q.missingAmount || b.Close <= 0 {
			continue
		}
		row := quote{NoPct: q.ref <= 0, Amount: q.amount}
		if !row.NoPct {
			row.Pct = pct(b.Close, q.ref)
		}
		rows = append(rows, row)
		if q.prior > 0 && !row.NoPct {
			sum += row.Pct
			yCount++
		}
		prices := q.point(c).prices()
		prices.retained = !ok
		e := prices.events(q.up, q.down, q.free)
		if q.free || e.upper == nil {
			continue
		}
		denom++
		if e.touched != nil {
			knownTouch++
		}
		if e.touched == true {
			touch++
		}
		if e.upper == true {
			atUp++
			high = max(high, q.prior+1)
		}
		if e.lower == true {
			atDown++
		}
		if q.prior > 0 {
			candidates++
			if e.upper == true {
				yUp++
			}
		}
	}
	if len(rows) == 0 {
		return nil
	}
	m := summarize(rows)
	r := obj{"time": key, "up": m["up"], "flat": m["flat"], "down": m["down"], "median": m["median"], "total": m["total"], "bandTotal": denom, "received": len(g), "priorMatched": yCount, "prior": prior}
	if denom > 0 {
		r["atUp"] = atUp
		r["atDown"] = atDown
		r["touchSample"] = knownTouch
		if knownTouch < denom {
			r["sampleOnly"] = true
		}
		if knownTouch > 0 {
			r["touched"] = touch
			r["offHigh"] = touch - atUp
		}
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
	}
	return r
}
