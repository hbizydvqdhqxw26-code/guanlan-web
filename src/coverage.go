package main

import (
	"crypto/sha256"
	"fmt"
	"maps"
	"math"
	"slices"
	"strings"
	"time"
)

// The exchange listing interval, not the presence of a price, defines identity.
// Keep suspended names in the universe. Their price rows are optional.
type universe struct {
	day                                    string
	listed, suspended, first               map[string]bool
	refs                                   map[string]float64
	skipped                                int
	directoryIncomplete, suspensionUnknown bool
}

func postTTL(day string, normal time.Duration) time.Duration {
	if day == today() {
		return min(normal, 45*time.Second)
	}
	return normal
}
func identities(day string) (*universe, error) {
	return memo("identities:"+day, 5*time.Minute, func() (*universe, error) {
		cat, err := catalog()
		if err != nil {
			return nil, err
		}
		u := &universe{day: day, listed: map[string]bool{}, first: map[string]bool{}, skipped: cat.Skipped}
		include := func(code, listed, delisted string) {
			if !aShare(code) || !validInterval(listed, delisted) {
				u.skipped++
				return
			}
			if listed <= day && (delisted == "" || day < delisted) {
				u.listed[code] = true
				if listed == day {
					u.first[code] = true
				}
			}
		}
		for code, entry := range cat.Names {
			include(code, entry.Listed, entry.Delisted)
		}
		if day < today() {
			retired, err := memo("delisted:"+today(), 12*time.Hour, func() (table, error) {
				return ts("stock_basic", params{"list_status": "D"}, "ts_code,list_date,delist_date", 12*time.Hour)
			})
			if err != nil {
				u.directoryIncomplete = true
			} else {
				for _, row := range retired.Items {
					if len(row) != 3 {
						u.skipped++
						continue
					}
					code := str(row[0])
					if !aShare(code) {
						continue
					}
					if str(row[2]) == "" {
						u.skipped++
						continue
					}
					include(code, str(row[1]), str(row[2]))
				}
			}
		}
		if len(u.listed) == 0 {
			return u, fmt.Errorf("无可核对的上市身份")
		}
		u.directoryIncomplete = u.directoryIncomplete || u.skipped > 0
		susp, err := ts("suspend_d", params{"trade_date": day}, "ts_code,trade_date,suspend_timing,suspend_type", min(ttl(day), 5*time.Minute))
		if err != nil {
			u.suspensionUnknown = true
			return u, nil
		}
		u.suspended = map[string]bool{}
		resumed := map[string]bool{}
		for _, row := range susp.Items {
			if len(row) != 4 || row[1] != day || !validCode.MatchString(str(row[0])) || (row[3] != "R" && row[3] != "S") {
				u.suspensionUnknown = true
				continue
			}
			code := str(row[0])
			if !u.listed[code] {
				continue
			}
			if _, ok := row[2].(string); row[2] != nil && !ok {
				u.suspensionUnknown = true
				continue
			}
			if row[3] == "R" {
				resumed[code] = true
			} else if row[2] == nil || row[2] == "" {
				u.suspended[code] = true
			}
		}
		for code := range resumed {
			delete(u.suspended, code)
		}
		return u, nil
	})
}

func (u universe) withBands(bands table) *universe {
	u.refs = make(map[string]float64, len(bands.Items))
	bjCodes := map[string]bool{}
	needMapping := false
	for _, row := range bands.Items {
		code := str(row[0])
		if numberPresent(row[2]) && num(row[2]) > 0 {
			u.refs[code] = num(row[2])
		}
		if strings.HasSuffix(code, ".BJ") {
			bjCodes[code] = true
			if !u.listed[code] && !strings.HasPrefix(code, "92") {
				needMapping = true
			}
		}
	}
	if !needMapping {
		return &u
	}
	aliases, err := ts("bse_mapping", params{}, "o_code,n_code", 24*time.Hour)
	if err != nil {
		return &u
	}
	u.listed, u.first, u.suspended = maps.Clone(u.listed), maps.Clone(u.first), maps.Clone(u.suspended)
	for _, row := range aliases.Items {
		old, current := str(row[0]), str(row[1])
		if bjCodes[old] && !u.listed[old] && u.listed[current] && !bjCodes[current] {
			for _, set := range []map[string]bool{u.listed, u.first, u.suspended} {
				if set[current] {
					delete(set, current)
					set[old] = true
				}
			}
		}
	}
	return &u
}

type coverage struct {
	SkippedIdentities   int      `json:"skippedIdentities,omitempty"`
	DirectoryIncomplete bool     `json:"directoryIncomplete,omitempty"`
	SuspensionUnknown   bool     `json:"suspensionUnknown,omitempty"`
	FirstDay            int      `json:"firstDayReferences"`
	Returned            int      `json:"returned"`
	Quoted              int      `json:"quoted"`
	Traded              int      `json:"traded"`
	Comparable          int      `json:"comparable"`
	Unconfirmed         int      `json:"unconfirmed"`
	Conflicts           int      `json:"conflicts"`
	WaitingVenues       []string `json:"waitingVenues,omitempty"`
	State               string   `json:"state"`
	Listed              int      `json:"listed"`
	Expected            int      `json:"expected"`
	Valid               int      `json:"valid"`
	Suspended           int      `json:"suspended"`
	NoTrade             int      `json:"noTrade"`
	Missing             int      `json:"missing"`
	Invalid             int      `json:"invalid"`
	BadTime             int      `json:"badTime"`
	Unknown             int      `json:"unexpected"`
	Duplicate           int      `json:"duplicate"`
	Truncated           bool     `json:"truncated,omitempty"`
	Example             string   `json:"example,omitempty"`
}

func (v coverage) err() error {
	if v.State == "complete" || v.State == "observed" {
		return nil
	}
	if v.State == "pending" {
		return fmt.Errorf("等待成交样本，已成交 %d/%d，待确认市场 %v", v.Valid, v.Expected, v.WaitingVenues)
	}
	var details []string
	if v.DirectoryIncomplete {
		details = append(details, "上市目录未核全")
	}
	if v.SuspensionUnknown {
		details = append(details, "停复牌未核全")
	}
	for _, issue := range []struct {
		label string
		count int
	}{
		{"未证实", v.Unconfirmed}, {"成交冲突", v.Conflicts}, {"缺失", v.Missing}, {"无效", v.Invalid}, {"时间异常", v.BadTime}, {"目录外", v.Unknown}, {"重复", v.Duplicate},
	} {
		if issue.count > 0 {
			details = append(details, fmt.Sprintf("%s %d", issue.label, issue.count))
		}
	}
	if v.Truncated {
		details = append(details, "返回截断")
	}
	if v.Example != "" {
		details = append(details, "例如 "+v.Example)
	}
	return fmt.Errorf("行情未齐，成交有效 %d/%d · %s", v.Valid, v.Expected, strings.Join(details, "、"))
}
func numberPresent(a any) bool {
	x, ok := a.(float64)
	return ok && finite(x)
}
func validBar(o, h, l, c, vol, amount any) bool {
	return validOHLC(o, h, l, c) && numberPresent(vol) && num(vol) > 0 && numberPresent(amount) && num(amount) > 0
}
func validOHLC(o, h, l, c any) bool {
	for _, x := range []any{o, h, l, c} {
		if !numberPresent(x) || num(x) <= 0 {
			return false
		}
	}
	return num(h) >= max(num(o), num(c)) && num(l) <= min(num(o), num(c))
}
func sourceClock(day, stamp, phase string, at time.Time) bool {
	t, e := time.ParseInLocation(time.DateTime, stamp, sh)
	if e != nil || len(stamp) != 19 || stamp[:10] != iso(day) || t.After(at) {
		return false
	}
	if phase != "休市" && phase != "盘前" && day != at.In(sh).Format("20060102") {
		return false
	}
	h := stamp[11:]
	// A valid last trade may stand until the next match. Check its age at
	// the end of continuous trading, still rejecting old or future rows.
	freshAtBoundary := func(boundary string) bool {
		return clockSec(boundary)-clockSec(h) <= quoteAgeSeconds
	}
	switch phase {
	case "盘中":
		if tradingStage(at, true) == "收盘集合竞价" {
			return freshAtBoundary("14:57:00")
		}
		return h >= "09:30:00" && (h <= "11:30:00" || h >= "13:00:00") && h <= "15:00:00" && freshTime(day, h, at)
	case "午休":
		return freshAtBoundary("11:30:00") && h < "11:31:00"
	default:
		return h >= "15:00:00"
	}
}

// The row set, cumulative trades, usable bars and comparable prices have
// different denominators. An empty price record proves none of the latter.
func (u *universe) check(t table, phase string, at time.Time) coverage {
	return u.checkAgainst(t, phase, at, nil)
}
func (u *universe) checkAgainst(t table, phase string, at time.Time, prior *frame) coverage {
	return u.inspect(t, phase, at, prior, nil)
}

// Coverage describes the whole response. Keep usable observations even when
// another symbol or an optional measurement prevents full coverage.
func (u *universe) inspect(t table, phase string, at time.Time, prior *frame, usable *table) coverage {
	v := coverage{Listed: len(u.listed), Suspended: len(u.suspended), Expected: len(u.listed) - len(u.suspended), State: "partial"}
	v.SkippedIdentities, v.DirectoryIncomplete, v.SuspensionUnknown = u.skipped, u.directoryIncomplete, u.suspensionUnknown
	seen := make(map[string]bool, len(t.Items))
	duplicates := map[string]bool{}
	issue := func(c string) {
		if v.Example == "" || c < v.Example {
			v.Example = c
		}
	}
	rt := phase != ""
	if prior != nil && (prior.date != u.day || prior.replay) {
		prior = nil
	}
	// Never infer a complete trading sample for a venue from order books alone.
	quotedOnly := map[string]bool{}
	traded := map[string]bool{}
	for _, r := range t.Items {
		if rt && len(r) != 15 || !rt && len(r) != 10 {
			v.Invalid++
			continue
		}
		c := str(r[0])
		if !aShare(c) || u.listed != nil && !u.listed[c] {
			v.Unknown++
			issue(c)
			continue
		}
		if seen[c] {
			duplicates[c] = true
			v.Duplicate++
			issue(c)
			continue
		}
		seen[c] = true
		v.Returned++
		if rt && !sourceClock(u.day, str(r[2]), phase, at) || !rt && r[1] != u.day {
			v.BadTime++
			issue(c)
			continue
		}
		o, h, l, close, ref := r[2], r[3], r[4], r[5], r[6]
		book := false
		if rt {
			o, h, l, close, ref = r[4], r[5], r[6], r[7], r[3]
			book = activeBook(r[11], r[12], r[13], r[14])
		}
		if rt && prior != nil && str(r[2]) < prior.depth[c].Time {
			v.BadTime++
			issue(c)
			continue
		}
		if book {
			v.Quoted++
		}
		if num(r[8]) > 0 && num(r[9]) > 0 {
			v.Traded++
		}
		if u.suspended[c] {
			// Absence is explained by the dated full-day suspension, not by zeros.
			if num(r[8]) != 0 || num(r[9]) != 0 || rt && num(r[10]) > 0 {
				v.Conflicts++
				issue(c)
			}
			continue
		}
		basis, _ := u.reference(c, ref, rt)
		if r[8] == 0.0 && r[9] == 0.0 {
			// Cumulative zero is plausible before the first trade. It is not
			// evidence by itself, even with an intact timestamp and reference.
			if !idlePrice(o, h, l, close, basis) || rt && r[10] != nil && r[10] != 0.0 || !rt && r[7] != nil && r[7] != 0.0 {
				v.Invalid++
				issue(c)
				continue
			}
			if prior != nil && prior.executed(c) {
				v.Conflicts++
				issue(c)
				continue
			}
			if rt && book {
				if usable != nil {
					usable.Items = append(usable.Items, r)
				}
				v.NoTrade++
				quotedOnly[c[7:]] = true
			} else if !rt && prior != nil && prior.closingNoTrade(c) {
				v.NoTrade++
			} else {
				v.Unconfirmed++
				issue(c)
			}
			continue
		}
		// A null measurement is not evidence of zero trading. Reject explicit
		// zero placeholders above, and never carry a malformed price into a bar.
		if usable != nil && validOHLC(o, h, l, close) && (num(r[8]) > 0 || num(r[9]) > 0 || r[8] == nil && r[9] == nil) {
			usable.Items = append(usable.Items, r)
		}
		if !validBar(o, h, l, close, r[8], r[9]) {
			v.Invalid++
			issue(c)
			continue
		}
		v.Valid++
		traded[c[7:]] = true
		if basis > 0 {
			if !rt && r[7] != nil && (!numberPresent(r[7]) || math.Abs((num(close)/basis-1)*100-num(r[7])) > 0.000051) {
				v.Invalid++
				issue(c)
				continue
			}
			v.Comparable++
			if u.first[c] {
				v.FirstDay++
			}
		}
	}
	for c := range u.listed {
		if seen[c] {
			continue
		}
		if !u.suspended[c] {
			v.Missing++
			issue(c)
		}
	}
	// Same-day trades cannot be undone by a later suspension file or a blank row.
	if prior != nil {
		for _, r := range prior.rows {
			if u.suspended[r.Code] || !u.listed[r.Code] {
				v.Conflicts++
				issue(r.Code)
			}
		}
	}
	if usable != nil && len(duplicates) > 0 {
		usable.Items = slices.DeleteFunc(usable.Items, func(r []any) bool { return duplicates[str(r[0])] })
	}
	for venue := range quotedOnly {
		if !traded[venue] {
			v.WaitingVenues = append(v.WaitingVenues, venue)
		}
	}
	slices.Sort(v.WaitingVenues)
	v.Truncated = t.Has_more
	if v.Missing+v.Invalid+v.Unknown+v.Duplicate+v.BadTime+v.Conflicts+v.Unconfirmed > 0 || v.Truncated || v.DirectoryIncomplete || v.SuspensionUnknown {
		return v
	}
	if v.Valid == 0 || len(v.WaitingVenues) > 0 {
		v.State = "pending"
		return v
	}
	if v.Valid+v.NoTrade == v.Expected {
		v.State = "complete"
		if rt && v.NoTrade > 0 || v.Comparable < v.Valid {
			v.State = "observed"
		}
	}
	return v
}
func (f *frame) executed(c string) bool {
	if f.sample != nil {
		_, ok := f.sample.rows[c]
		return ok
	}
	return slices.ContainsFunc(f.rows, func(q quote) bool { return q.Code == c })
}
func (f *frame) closingNoTrade(c string) bool {
	x, ok := f.depth[c]
	return ok && !f.suspended[c] && !f.executed(c) && activeBook(x.Bid, x.BidSize, x.Ask, x.AskSize) &&
		len(x.Time) == 19 && x.Time[:10] == iso(f.date) && x.Time[11:] >= "15:00:00"
}
func (u *universe) reference(c string, raw any, rt bool) (float64, string) {
	if numberPresent(raw) && num(raw) > 0 {
		if rt {
			return num(raw), "rt_k.pre_close"
		}
		return num(raw), "daily.pre_close"
	}
	if u.refs[c] > 0 {
		return u.refs[c], "stk_limit.pre_close"
	}
	return 0, ""
}

// A market maker or a resting order is evidence of an active quote, not a fill.
func activeBook(bidPx, bidSize, askPx, askSize any) bool {
	side := func(p, n any) bool { return numberPresent(p) && numberPresent(n) && num(p) > 0 && num(n) > 0 }
	bid, ask := side(bidPx, bidSize), side(askPx, askSize)
	return (bid || ask) && (!bid || !ask || num(bidPx) <= num(askPx))
}
func idlePrice(o, h, l, c any, basis float64) bool {
	for _, x := range []any{o, h, l, c} {
		if x != 0.0 && !(basis > 0 && x == basis) {
			return false
		}
	}
	return true
}
func dailyUniverse(day string) *universe {
	u, _ := identities(day)
	if u == nil {
		u = &universe{day: day, directoryIncomplete: true, suspensionUnknown: true}
	}
	bands, _ := priceBands(day)
	return u.withBands(bands)
}

func observedDaily(day string) (table, coverage, error) {
	return dailyUniverse(day).observeDaily()
}

func (u *universe) observeDaily() (table, coverage, error) {
	day := u.day
	t, e := memo("raw"+day, postTTL(day, 2*time.Minute), func() (table, error) { return ts("daily", params{"trade_date": day}, dailyFields, ttl(day)) })
	if e != nil {
		return table{}, coverage{State: "unknown", Listed: len(u.listed), Expected: len(u.listed) - len(u.suspended), Suspended: len(u.suspended)}, e
	}
	prior, _ := latest()
	data := table{Fields: t.Fields}
	v := u.inspect(t, "", time.Time{}, prior, &data)
	if len(data.Items) == 0 && v.err() != nil {
		return data, v, v.err()
	}
	return data, v, nil
}

func dailyRecord(day, code string) []any {
	return dailyUniverse(day).dailyRecord(code)
}

func (u *universe) dailyRecord(code string) []any {
	data, _, err := u.observeDaily()
	if err == nil {
		for _, r := range data.Items {
			if r[0] == code {
				return r
			}
		}
	}
	return nil
}

func stockST(day string) (map[string]bool, error) {
	return memo("st:"+day, time.Hour, func() (map[string]bool, error) {
		t, e := ts("stock_st", params{"trade_date": day}, "ts_code,trade_date", ttl(day))
		if e != nil {
			return nil, e
		}
		rows := uniqueDayRows(t, day, 2)
		st := map[string]bool{}
		for _, row := range rows.Items {
			st[str(row[0])] = true
		}
		if len(st) != len(t.Items) || len(st) == 0 {
			return st, fmt.Errorf("ST 名单未核全，有效 %d/%d", len(st), len(t.Items))
		}
		return st, nil
	})
}

// Metadata is keyed by security and trading day. A duplicate makes that
// identity ambiguous, without revoking other securities' valid fields.
func uniqueDayRows(t table, day string, width int) table {
	count := map[string]int{}
	for _, r := range t.Items {
		if len(r) == width && r[1] == day && aShare(str(r[0])) {
			count[str(r[0])]++
		}
	}
	rows := make([][]any, 0, len(count))
	for _, r := range t.Items {
		if len(r) == width && r[1] == day && count[str(r[0])] == 1 {
			rows = append(rows, r)
		}
	}
	t.Items = rows
	return t
}

type equity struct{ total, floating, upper, lower float64 }
type equityData struct {
	rows   map[string]equity
	digest [32]byte
}

func readEquity(day string, t table) equityData {
	t = uniqueDayRows(t, day, 7)
	m := map[string]equity{}
	// Hash only consumed fields, once per metadata read. Ignore provider order.
	fields := make(map[string][4]float64, len(t.Items))
	for _, r := range t.Items {
		c := str(r[0])
		x := equity{upper: num(r[5]), lower: num(r[6])}
		if numberPresent(r[2]) && num(r[2]) > 0 {
			x.total = math.Round(num(r[2]) * 10000)
		}
		if numberPresent(r[3]) && num(r[3]) > 0 {
			x.floating = math.Round(num(r[3]) * 10000)
		}
		if x.total > 0 && x.floating > x.total {
			x.total, x.floating = 0, 0
		}
		m[c] = x
		fields[c] = [4]float64{x.total, x.floating, x.upper, x.lower}
	}
	return equityData{m, sha256.Sum256(toJSON(fields))}
}
func premarket(day string) (equityData, error) {
	return memo("pre:"+day, time.Hour, func() (equityData, error) {
		t, e := ts("stk_premarket", params{"trade_date": day}, "ts_code,trade_date,total_share,float_share,pre_close,up_limit,down_limit", ttl(day))
		if e != nil {
			return equityData{}, e
		}
		return readEquity(day, t), nil
	})
}
