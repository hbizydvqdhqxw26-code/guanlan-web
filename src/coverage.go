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
	listDates                              map[string]string
	names                                  map[string]security
	oldSuspended                           map[string]bool
	refs                                   map[string]float64
	bands                                  table
	skipped                                int
	directoryIncomplete, suspensionUnknown bool
}

func postTTL(day string, normal time.Duration) time.Duration {
	if day == today() {
		return min(normal, 45*time.Second)
	}
	return normal
}
func listingDay(day, listed string) bool {
	return listed != "" && listed == day
}

func listingSession(code, day, listed string) bool {
	if listed != "" {
		return listingDay(day, listed)
	}
	cat, err := catalog()
	return err == nil && listingDay(day, cat.Names[code].Listed)
}

func identities(day string) (*universe, error) {
	return memo("identities:"+day, 5*time.Minute, func() (*universe, error) {
		cat, err := catalog()
		if err != nil {
			return nil, err
		}
		u := &universe{day: day, listed: map[string]bool{}, first: map[string]bool{}, skipped: cat.Skipped}
		u.listDates = make(map[string]string, len(cat.Names))
		if day == today() {
			u.names = cat.Names
		}
		include := func(code, listed, delisted string) {
			if !aShare(code) || !validInterval(listed, delisted) {
				u.skipped++
				return
			}
			if listed <= day && (delisted == "" || day < delisted) {
				u.listed[code] = true
				u.listDates[code] = listed
				if listingDay(day, listed) {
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
		u.suspensionUnknown = susp.Has_more
		u.suspended = map[string]bool{}
		resumed := map[string]bool{}
		for _, row := range susp.Items {
			if len(row) != 4 || row[1] != day || !validCode.MatchString(str(row[0])) || (row[3] != "R" && row[3] != "S") {
				u.suspensionUnknown = true
				continue
			}
			code := str(row[0])
			legacy := !u.listed[code] && strings.HasSuffix(code, ".BJ") && !strings.HasPrefix(code, "92")
			if !u.listed[code] && !legacy {
				continue
			}
			if _, ok := row[2].(string); row[2] != nil && !ok {
				u.suspensionUnknown = true
				continue
			}
			if row[3] == "R" {
				resumed[code] = true
			} else if row[2] == nil || row[2] == "" {
				if legacy {
					if u.oldSuspended == nil {
						u.oldSuspended = map[string]bool{}
					}
					u.oldSuspended[code] = true
				} else {
					u.suspended[code] = true
				}
			}
		}
		for code := range resumed {
			delete(u.suspended, code)
			delete(u.oldSuspended, code)
		}
		return u, nil
	})
}

func (u universe) withBands(bands table) *universe {
	u.bands = bands
	u.refs = make(map[string]float64, len(bands.Items))
	bjCodes := map[string]bool{}
	needMapping := false
	for _, row := range bands.Items {
		code := str(row[0])
		u.refs[code] = num(row[2])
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
	u.listDates = maps.Clone(u.listDates)
	for _, row := range aliases.Items {
		old, current := str(row[0]), str(row[1])
		if bjCodes[old] && !u.listed[old] && u.listed[current] && !bjCodes[current] {
			if u.listDates != nil {
				u.listDates[old] = u.listDates[current]
				delete(u.listDates, current)
			}
			if u.oldSuspended[old] {
				u.suspended[old] = true
			}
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

type quoteIssue struct {
	Code     string `json:"code"`
	Name     string `json:"name,omitempty"`
	Reason   string `json:"reason"`
	Stamp    string `json:"stamp,omitempty"`
	Previous string `json:"previous,omitempty"`
}

type coverage struct {
	details             []quoteIssue
	SkippedIdentities   int    `json:"skippedIdentities,omitempty"`
	DirectoryIncomplete bool   `json:"directoryIncomplete,omitempty"`
	SuspensionUnknown   bool   `json:"suspensionUnknown,omitempty"`
	FirstDay            int    `json:"firstDayReferences"`
	Returned            int    `json:"returned"`
	Traded              int    `json:"traded"`
	Comparable          int    `json:"comparable"`
	Conflicts           int    `json:"conflicts"`
	State               string `json:"state"`
	Listed              int    `json:"listed"`
	Expected            int    `json:"expected"`
	Valid               int    `json:"valid"`
	Suspended           int    `json:"suspended"`
	Missing             int    `json:"missing"`
	Invalid             int    `json:"invalid"`
	BadTime             int    `json:"badTime"`
	sourceTimes         map[string]string
	Unknown             int    `json:"unexpected"`
	Duplicate           int    `json:"duplicate"`
	Truncated           bool   `json:"truncated,omitempty"`
	Example             string `json:"example,omitempty"`
	amount              float64
	amountCount         int
	// A valid, dated trading reference can survive rejection of the trade.
	untradedRefs map[string]float64
	books        [][]any // Identified snapshots without a usable trade.
}

func (v coverage) err() error {
	// Coverage describes the response itself. A later wall clock cannot
	// make a previously observed trade disappear or change this result.
	if v.Expected > 0 && v.Valid == v.Expected && !v.DirectoryIncomplete && !v.SuspensionUnknown && !v.Truncated && v.Invalid+v.Unknown+v.Duplicate+v.BadTime+v.Conflicts == 0 {
		return nil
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
		{"成交冲突", v.Conflicts}, {"缺失", v.Missing}, {"无效", v.Invalid}, {"时间异常", v.BadTime}, {"目录外", v.Unknown}, {"重复", v.Duplicate},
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
func validPrice(open, high, low, close any) bool {
	if !numberPresent(close) || num(close) <= 0 {
		return false
	}
	for _, price := range []any{open, high, low} {
		if price != nil && (!numberPresent(price) || num(price) <= 0) {
			return false
		}
	}
	return (high == nil || num(high) >= max(num(open), num(close))) &&
		(low == nil || num(low) <= num(close) && (open == nil || num(low) <= num(open)))
}

// Open and last are independent observations. Reject an impossible
// extreme without removing either observation or the opposite extreme.
func invalidExtremes(open, high, low, last float64) (badHigh, badLow bool) {
	badHigh = high < open || high < last
	badLow = low > last && last > 0 || low > open && open > 0
	if high > 0 && low > high && !badHigh && !badLow {
		return true, true
	}
	return badHigh, badLow
}

// Reject individual invalid OHLC fields without modifying the provider's table.
// A price with positive turnover can still stand on its own.
func cleanTrade(row []any, start int, live bool) ([]any, bool) {
	close := row[start+3]
	if !numberPresent(close) || num(close) <= 0 || row[8] == 0.0 {
		return row, false
	}
	positive := func(x any) bool { return numberPresent(x) && num(x) > 0 }
	if live && !positive(row[8]) && !positive(row[9]) {
		return row, false
	}
	copied := false
	clear := func(i int) {
		if !copied {
			row = slices.Clone(row)
			copied = true
		}
		row[i] = nil
	}
	for _, i := range []int{start, start + 1, start + 2, 8, 9} {
		if row[i] != nil && !positive(row[i]) {
			clear(i)
		}
	}
	open, high, low := num(row[start]), num(row[start+1]), num(row[start+2])
	badHigh, badLow := invalidExtremes(open, high, low, num(close))
	if high > 0 && badHigh {
		clear(start + 1)
	}
	if badLow {
		clear(start + 2)
	}
	return row, true
}

// Row identity is independent of how recently this instrument traded.
func rowStamp(day, stamp, phase string, at time.Time) (string, bool) {
	t, e := time.ParseInLocation(time.DateTime, stamp, sh)
	if e != nil || len(stamp) != 19 || stamp[:10] != iso(day) || t.After(at) || (phase != "休市" && phase != "盘前" && day != at.In(sh).Format("20060102")) {
		return "", false
	}
	h := stamp[11:]
	// A feed timestamp may advance without a matching trade during lunch.
	// Bound the observation clock, retaining the unmodified supplier stamp.
	if h > "11:30:00" && h < "13:00:00" {
		return iso(day) + " 11:30:00", true
	}
	return stamp, h >= "09:25:00" && (h <= "15:00:00" || phase == "已收盘" || phase == "休市" || phase == "盘前")
}

// A previous session is still visible while the afternoon feed is waiting.
// An idle clock within a session is not a transport failure.
func sourceClock(day, stamp, phase string, at time.Time) bool {
	t, ok := rowStamp(day, stamp, phase, at)
	if !ok {
		return false
	}
	return (phase != "盘中" && phase != "已收盘") || at.In(sh).Hour() < 13 || t[11:] >= "13:00:00"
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
	seen := make(map[string]int, len(t.Items))
	rt := phase != ""
	width := 10
	if rt {
		width = 15
	}
	for _, row := range t.Items {
		if len(row) == width {
			seen[str(row[0])]++
		}
	}
	explain := func(c, reason, stamp string) {
		detail := quoteIssue{Code: c, Name: u.names[c].Name, Reason: reason, Stamp: stamp}
		if prior != nil && prior.date == u.day && !prior.replay {
			detail.Previous = prior.depth[c].label()
		}
		v.details = append(v.details, detail)
	}
	issue := func(c string) {
		if v.Example == "" || c < v.Example {
			v.Example = c
		}
	}
	if prior != nil && (prior.date != u.day || prior.replay) {
		prior = nil
	}
	for _, r := range t.Items {
		if len(r) != width {
			v.Invalid++
			continue
		}
		c := str(r[0])
		if !aShare(c) || u.listed != nil && !u.listed[c] {
			v.Unknown++
			explain(c, "身份不在当日证券目录", "")
			issue(c)
			continue
		}
		if seen[c] > 1 {
			explain(c, "重复证券，无法选定报价", "")
			v.Duplicate += seen[c] - 1
			seen[c] = -1
			issue(c)
		}
		if seen[c] < 0 {
			continue
		}
		v.Returned++
		if rt {
			raw := str(r[2])
			stamp, ok := rowStamp(u.day, raw, phase, at)
			if !ok {
				reason := "源时间格式或交易时段异常"
				if tm, e := time.ParseInLocation(time.DateTime, raw, sh); e == nil {
					if tm.Format("20060102") != u.day {
						reason = "报价交易日不符"
					} else if tm.After(at) {
						reason = fmt.Sprintf("源时间领先接收时钟 %d 毫秒", tm.Sub(at).Milliseconds())
					}
				}
				explain(c, reason, raw)
				v.BadTime++
				issue(c)
				continue
			}
			if stamp != raw {
				if v.sourceTimes == nil {
					v.sourceTimes = map[string]string{}
				}
				v.sourceTimes[c] = raw
				r = slices.Clone(r)
				r[2] = stamp
			}
		} else if r[1] != u.day {
			explain(c, "日线日期不符", str(r[1]))
			v.BadTime++
			issue(c)
			continue
		}
		start, ref := 2, r[6]
		if rt {
			start, ref = 4, r[3]
			if prior != nil {
				raw := v.sourceTimes[c]
				if raw == "" {
					raw = str(r[2])
				}
				if raw < prior.depth[c].label() {
					explain(c, "源时间回退，本轮不参统", raw)
					v.BadTime++
					issue(c)
					continue
				}
			}
		}
		r, valid := cleanTrade(r, start, rt)
		if (u.suspended[c] || !valid) && numberPresent(ref) && num(ref) > 0 {
			if v.untradedRefs == nil {
				v.untradedRefs = map[string]float64{}
			}
			v.untradedRefs[c] = num(ref)
		}
		if u.suspended[c] {
			explain(c, "停牌，不计入应有样本", "")
			if num(r[8]) > 0 || num(r[9]) > 0 {
				v.Conflicts++
				issue(c)
			}
			continue
		}
		if numberPresent(r[9]) && num(r[9]) > 0 && r[8] != 0.0 {
			if rt {
				v.amount += num(r[9])
			} else {
				v.amount += dailyYuan(num(r[9]))
			}
			v.amountCount++
		}
		if !valid {
			why := "缺有效成交价"
			if r[8] == 0.0 || rt && num(r[8]) <= 0 && num(r[9]) <= 0 {
				why = "无有效成交量额"
			}
			explain(c, why, "")
			if rt {
				v.books = append(v.books, r)
			}
			v.Invalid++
			if prior != nil && prior.executed(c) {
				v.Conflicts++
			}
			issue(c)
			continue
		}
		if r[start] == nil || r[start+1] == nil || r[start+2] == nil {
			explain(c, "开高低不齐，保留成交价", "")
			v.Invalid++
			issue(c)
		}
		if usable != nil {
			usable.Items = append(usable.Items, r)
		}
		v.Valid++
		v.Traded++
		basis, _ := reference(ref, rt, u.refs[c])
		if basis <= 0 {
			explain(c, "缺参考价，仅排除涨跌幅", "")
		}
		if basis > 0 {
			v.Comparable++
			if u.first[c] {
				v.FirstDay++
			}
		}
	}
	for c := range u.listed {
		if seen[c] != 0 {
			continue
		}
		if u.suspended[c] {
			explain(c, "停牌，不计入应有样本", "")
		} else {
			v.Missing++
			why := t.failures[c]
			if why == "" {
				why = "上游未返回"
				if t.Has_more {
					why = "返回截断"
				}
			}
			explain(c, why, "")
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
	slices.SortFunc(v.details, func(a, b quoteIssue) int { return strings.Compare(a.Code, b.Code) })
	v.Truncated = t.Has_more
	if v.err() == nil {
		v.State = "complete"
		if v.Comparable < v.Valid || v.amountCount < v.Valid {
			v.State = "observed"
		}
	}
	return v
}
func (f *frame) executed(c string) bool {
	if _, ok := f.carried[c]; ok {
		return true
	}
	if f.sample != nil {
		_, ok := f.sample.rows[c]
		return ok
	}
	return slices.ContainsFunc(f.rows, func(q quote) bool { return q.Code == c })
}

// A market row owns its published reference. Only stk_limit supplies a
// missing one; neither the preceding close nor stk_premarket is a substitute.
func reference(raw any, rt bool, band float64) (float64, string) {
	if numberPresent(raw) && num(raw) > 0 {
		if rt {
			return num(raw), "rt_k.pre_close"
		}
		return num(raw), "daily.pre_close"
	}
	if band > 0 && finite(band) {
		return band, "stk_limit.pre_close"
	}
	return 0, ""
}

func dailyYuan(thousands float64) float64 { return thousands * 1000 }

func (v coverage) describe(summary obj) {
	summary["coverage"] = v
	summary["sampleOnly"] = v.err() != nil
	if v.amountCount > 0 {
		summary["amount"], summary["amountCount"] = math.Round(v.amount), v.amountCount
	}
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

// The typed store may also contain isolated symbols. Only a validated
// market import is a candidate for the dated market sample. Coverage is
// still checked against the listing universe by observeDaily.
func (b *historyBook) marketDay(day string) (table, error) {
	id := dateID(day)
	codes := map[string]bool{}
	for _, part := range b.files {
		for code, blocks := range part.ByCode {
			if len(blocks) > 0 && blocks[0].First <= id && blocks[len(blocks)-1].Last >= id {
				codes[code] = true
			}
		}
	}
	out := table{Fields: strings.Split(dailyFields, ",")}
	for _, code := range slices.Sorted(maps.Keys(codes)) {
		pts, e := b.points(code, id, id)
		if e != nil {
			return table{}, e
		}
		if len(pts) == 0 || pts[0].Flags&hasTrade == 0 {
			continue
		}
		v := pts[0].V
		out.Items = append(out.Items, []any{code, day, lineNumber(v[histOpen]), lineNumber(v[histHigh]), lineNumber(v[histLow]), lineNumber(v[histClose]), lineNumber(v[histPrev]), nil, lineNumber(v[histVolume]), lineNumber(v[histAmount] / 1000)})
	}
	return out, nil
}

func rawMarketDay(day string) (table, error) {
	return memo("raw"+day, postTTL(day, 2*time.Minute), func() (table, error) {
		if day < today() {
			if b, err := openHistory(); err == nil && b != nil && b.index.Market[dateID(day)]&historyMask("daily") != 0 {
				if t, err := b.marketDay(day); err == nil && len(t.Items) > 0 {
					return t, nil
				}
			}
		}
		return ts("daily", params{"trade_date": day}, dailyFields, ttl(day))
	})
}

func (u *universe) observeDaily() (table, coverage, error) {
	t, e := rawMarketDay(u.day)
	if e != nil {
		return table{}, coverage{State: "unknown", Listed: len(u.listed), Expected: len(u.listed) - len(u.suspended), Suspended: len(u.suspended)}, e
	}
	prior, _ := latest()
	data := table{Fields: t.Fields, Received: t.Received}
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

type equity struct{ total, floating float64 }
type equityData struct {
	rows   map[string]equity
	digest [32]byte
}

func readEquity(day string, t table) equityData {
	t = uniqueDayRows(t, day, 4)
	m := map[string]equity{}
	// Hash only consumed fields, once per metadata read. Ignore provider order.
	fields := make(map[string][2]float64, len(t.Items))
	for _, r := range t.Items {
		c := str(r[0])
		x := equity{}
		if numberPresent(r[2]) && num(r[2]) > 0 {
			x.total = math.Round(num(r[2]) * 10000)
		}
		if numberPresent(r[3]) && num(r[3]) > 0 {
			x.floating = math.Round(num(r[3]) * 10000)
		}
		m[c] = x
		fields[c] = [2]float64{x.total, x.floating}
	}
	return equityData{m, sha256.Sum256(toJSON(fields))}
}
func premarket(day string) (equityData, error) {
	return memo("pre:"+day, time.Hour, func() (equityData, error) {
		t, e := ts("stk_premarket", params{"trade_date": day}, "ts_code,trade_date,total_share,float_share", ttl(day))
		if e != nil {
			return equityData{}, e
		}
		return readEquity(day, t), nil
	})
}
