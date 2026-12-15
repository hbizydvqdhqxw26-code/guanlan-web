package main

import (
	"cmp"
	"fmt"
	studies "guanlanweb/studies"
	"maps"
	"math"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

type quote struct {
	observedAt                                                   string
	seenHigh                                                     float64 // Evidence, not necessarily the high of a complete interval.
	retained                                                     bool
	stamp, rawMinute, sourceTime, barThrough                     string
	RefSource                                                    string
	FirstDay, NoPct                                              bool
	Ret5, Vol5                                                   *float64
	Code, Name, Industry, Venue, Spell, Reason, Pool             string
	Open, High, Low, Close, Prev, Pct, Vol, Shares, Amount, VWAP float64
	Level                                                        int
	Bin                                                          string
	Yesterday                                                    bool
	Turn, Ratio, Cap, TotalCap, PE, PB                           *float64
}
type dayData struct {
	received    string
	observedEnd string // last stock market time if no official rows exist
	observedAt  string // version of any retained quotes in a closing lookup
	identity    *universe
	Rows        []quote
	ByCode      map[string]int
	Summary     obj
	Sectors     []obj
	Pools       poolSet
	Catalog     string
}

// OHLC and traded volume do not require a previous price. A listing-day
// comparison uses a published trading reference, never a fictitious last close.
func (q *quote) basis(u *universe, raw any, rt bool) {
	q.Prev, q.RefSource = reference(raw, rt, u.refs[q.Code])
	q.FirstDay = u.first[q.Code]
	q.NoPct = q.Prev <= 0 || !(q.Close > 0)
	if !q.NoPct {
		q.Pct = pct(q.Close, q.Prev)
	}
}

func (q quote) changeAmount() float64 { return round(q.Close-q.Prev, 4) }
func (q quote) peakPct() float64      { return round(studies.Pct(q.High, q.Prev), 2) }
func (q quote) fromHighPct() float64  { return round(studies.Pct(q.Close, q.High), 2) }

func (q quote) describeReference(r obj) {
	for _, field := range []string{"open", "high", "low"} {
		if r[field] == 0.0 {
			delete(r, field)
		}
	}
	if q.Amount <= 0 {
		delete(r, "amount")
	}
	if q.Vol <= 0 {
		delete(r, "vol")
	}
	if q.NoPct {
		delete(r, "prev")
		delete(r, "preClose")
		delete(r, "pct")
		delete(r, "change_pct")
		r["referenceKind"] = "unknown"
		return
	}
	if q.RefSource == "" || !q.FirstDay && q.RefSource != "stk_limit.pre_close" && r["period"] == nil {
		return
	}
	r["referenceSource"] = q.RefSource
	if q.FirstDay {
		markListing(r, q.Prev)
	} else if q.RefSource == "stk_limit.pre_close" {
		delete(r, "prev")
		delete(r, "preClose")
		r["referenceKind"] = "tradingReference"
		r["referencePrice"] = q.Prev
	}
}
func markListing(r obj, price float64) {
	delete(r, "prev")
	delete(r, "preClose")
	r["referenceKind"], r["referencePrice"] = "listingDay", price
}

func (q quote) describeClose(day string, r obj) {
	if q.stamp != "" {
		r["priceSource"], r["final"] = "rt_k", false
		if q.observedAt != "" {
			r["observedAt"], r["updated"] = q.observedAt, !q.retained
		}
		if q.sourceTime != "" {
			r["observedThrough"], r["sourceTime"] = iso(day)+" "+q.stamp, q.sourceTime
		} else {
			r["tradeTime"] = iso(day) + " " + q.stamp
		}
	} else if q.Close > 0 {
		r["priceSource"], r["final"] = "daily", true
	}
}

func (q quote) view() obj {
	v := obj{"ret5": q.Ret5, "vol5": q.Vol5, "code": q.Code, "name": q.Name, "industry": q.Industry, "market": q.Venue, "open": q.Open, "high": q.High, "low": q.Low, "close": q.Close, "pct": q.Pct, "prev": q.Prev, "amount": q.Amount, "vol": q.Vol, "pool": q.Pool, "turn": q.Turn, "cap": q.Cap, "float_mv": q.Cap, "total_mv": q.TotalCap, "ratio": q.Ratio, "pe": q.PE, "pb": q.PB, "reason": q.Reason, "yesterday": q.Yesterday}
	if q.Level > 0 {
		v["level"] = q.Level
	}
	q.describeReference(v)
	if q.Vol > 0 {
		v["volumeShares"] = q.Shares
	}
	if q.VWAP > 0 {
		v["vwap"] = round(q.VWAP, 4)
		v["above"] = q.Close > q.VWAP
	}
	if a := studies.Amplitude(q.High, q.Low, q.Prev); finite(a) {
		v["amplitude"] = round(a, 2)
	}
	return v
}
func opt(v any, scale float64) *float64 {
	n, ok := v.(float64)
	if !ok {
		return nil
	}
	n *= scale
	return &n
}
func medianPct(values []float64) float64 {
	slices.Sort(values)
	n := len(values)
	return (values[(n-1)/2] + values[n/2]) / 2
}

func summarize(rows []quote) obj {
	var up, down, above, valid, amountCount int
	var amount, mean float64
	counts := make(map[string]int, len(msBreadthBinDefs))
	classified := 0
	change := make([]float64, 0, len(rows))
	for _, q := range rows {
		if q.VWAP > 0 {
			valid++
			if q.Close > q.VWAP {
				above++
			}
		}
		if q.Amount > 0 {
			amount += q.Amount
			amountCount++
		}
		if q.Bin != "" {
			counts[q.Bin]++
			classified++
		}
		if q.NoPct {
			continue
		}
		if q.Pct > 0 {
			up++
		} else if q.Pct < 0 {
			down++
		}
		mean += q.Pct
		change = append(change, q.Pct)
	}
	n := len(change)
	v := obj{"traded": len(rows), "up": up, "down": down, "flat": n - up - down, "total": n, "amount": math.Round(amount), "above": above, "valid": valid, "bins": msBreadthBins(counts)}
	v["amountCount"] = amountCount
	if classified != len(rows) {
		v["binSample"] = classified
	}
	if amountCount == 0 {
		delete(v, "amount")
	}
	if n > 0 {
		v["median"] = round(medianPct(change), 2)
		v["mean"] = round(mean/float64(n), 2)
		v["red"] = round(100*float64(up)/float64(n), 2)
	}
	if valid > 0 {
		v["abovePct"] = round(100*float64(above)/float64(valid), 2)
	}
	if down > 0 {
		v["ratio"] = round(float64(up)/float64(down), 2)
	}
	return v
}

// Only compare like samples. The observation itself keeps every usable field.
func covers(m obj, field string) bool {
	if m["beforeClose"] == true || m["mixed"] == true {
		return false
	}
	expected := numeric(m["traded"])
	if cv, ok := m["coverage"].(coverage); ok {
		if cv.DirectoryIncomplete || cv.SuspensionUnknown || cv.Truncated || cv.Expected == 0 {
			return false
		}
		expected = float64(cv.Expected)
	} else if cv, ok := m["coverage"].(map[string]any); ok {
		if cv["directoryIncomplete"] == true || cv["suspensionUnknown"] == true || cv["truncated"] == true {
			return false
		}
		expected = numeric(cv["expected"])
	} else if m["sampleOnly"] == true {
		return false
	}
	return expected > 0 && numeric(m[field]) == expected
}

// Eligibility applies to derived comparisons only. Never prune a day's facts.
func comparableMetric(m obj, k string) bool {
	if m[k] == nil {
		return false
	}
	switch k {
	case "up", "down", "flat", "median", "red", "ratio", "mean":
		return covers(m, "total")
	case "amount":
		return covers(m, "amountCount")
	case "abovePct":
		return covers(m, "valid")
	case "index":
		return m["provisionalIndex"] != true
	default:
		return m["estimated"] != true && m["poolPartial"] != true
	}
}
func sectors(rows []quote, themes bool) []obj {
	groups := map[string][]quote{}
	for _, r := range rows {
		if !themes {
			groups[r.Industry] = append(groups[r.Industry], r)
			continue
		}
		for _, tag := range tags(r.Reason) {
			groups[tag] = append(groups[tag], r)
		}
	}
	list := []obj{}
	for k, g := range groups {
		v := summarize(g)
		v["name"] = k
		leader := slices.MaxFunc(g, func(a, b quote) int {
			if a.NoPct != b.NoPct {
				if a.NoPct {
					return -1
				}
				return 1
			}
			return cmp.Compare(a.Pct, b.Pct)
		})
		if !leader.NoPct {
			v["leader"] = leader.view()
		}
		list = append(list, v)
	}
	slices.SortFunc(list, func(a, b obj) int {
		if themes && a["total"] != b["total"] {
			return cmp.Compare(b["total"].(int), a["total"].(int))
		}
		return cmp.Or(cmp.Compare(num(b["median"]), num(a["median"])), cmp.Compare(str(a["name"]), str(b["name"])))
	})
	return list
}
func tags(reason string) []string {
	var out []string
	for _, word := range strings.Split(reason, "+") {
		word = strings.TrimSpace(word)
		if word != "" && word != "-" && !slices.Contains(out, word) {
			out = append(out, word)
		}
	}
	return out
}
func dailyQuote(r []any, u *universe, s security, fallbackName string) quote {
	c := str(r[0])
	if s.Market == "" {
		s.Market = boardFor(c)
	}
	if s.Name == "" {
		s.Name = fallbackName
	}
	if s.Industry == "" {
		s.Industry = "未分类"
	}
	q := quote{Code: c, Name: s.Name, Industry: s.Industry, Venue: s.Market, Spell: s.Spell, Open: num(r[2]), High: num(r[3]), Low: num(r[4]), Close: num(r[5]), Vol: num(r[8]), Amount: dailyYuan(num(r[9]))}
	q.basis(u, r[6], false)
	q.Shares = math.Round(studies.Shares(q.Vol))
	q.VWAP, _ = studies.CalcDailyVWAP(q.Amount, q.Vol, q.Low, q.High)

	return q
}

func (q *quote) applyBasic(r []any) {
	q.Turn = opt(r[2], 1)
	q.Ratio = opt(r[3], 1)
	q.PE = opt(r[4], 1)
	q.PB = opt(r[5], 1)
	if num(r[6]) > 0 {
		q.TotalCap = opt(r[6], 1e4)
	}
	if num(r[7]) > 0 {
		q.Cap = opt(r[7], 1e4)
	}
}

// A missing close list changes only the distribution. Never manufacture
// pool rows, streaks or seal data from the day's prices.
func (d *dayData) summarizeDay(bands table) {
	p := d.Pools
	if p.Rows["zt"] != nil && p.Rows["dt"] != nil && p.PoolError == "" {
		for i := range d.Rows {
			q := &d.Rows[i]
			q.classifyBin(q.Pool == "zt", q.Pool == "dt")
		}
		d.Summary = summarize(d.Rows)
		return
	}
	// Same unique, dated rows as the trading references. Includes ST.
	for _, r := range bands.Items {
		if i, ok := d.ByCode[str(r[0])]; ok {
			q := &d.Rows[i]
			up, down, free := limitPrices(r)
			if e := q.events(up, down, free); up > 0 && e.upper != nil {
				q.classifyBin(e.upper == true, e.lower == true)
			}
		}
	}
	d.Summary = summarize(d.Rows)
	d.Summary["binSource"] = "价格推算 · 含 ST"
}

func dayFor(day string) (*dayData, error) {
	return memo("day"+day, postTTL(day, 25*time.Minute), func() (*dayData, error) {
		var daily, basic table
		var cv coverage
		var u *universe
		var names directory
		var p poolSet
		var err, basicErr error
		parallel(func() {
			u = dailyUniverse(day)
			daily, cv, err = u.observeDaily()
		},
			func() { names, _ = catalog() }, func() { p = pools(day) }, func() {
				basic, basicErr = basicData(day)
			})
		if err != nil {
			return nil, err
		}
		if basicErr != nil {
			basic = table{}
		}
		builds.Add(1)
		d := &dayData{received: daily.Received, identity: u, ByCode: map[string]int{}, Pools: p, Catalog: names.AsOf, Rows: make([]quote, 0, len(daily.Items))}

		for _, r := range daily.Items {
			c := str(r[0])
			q := dailyQuote(r, u, names.Names[c], p.Names[c])
			d.ByCode[c] = len(d.Rows)
			d.Rows = append(d.Rows, q)
		}
		for _, r := range basic.Items {
			if i, ok := d.ByCode[str(r[0])]; ok && str(r[1]) == day {
				d.Rows[i].applyBasic(r)
			}
		}
		for k, list := range p.Rows {
			for _, v := range list {
				if i, ok := d.ByCode[full(v.C)]; ok {
					q := &d.Rows[i]
					if k == "yzt" {
						q.Yesterday = true
						continue
					}
					q.Pool = k
					q.Level = v.Lbc
					q.Reason = p.Reasons[v.C]
				}
			}
		}
		d.summarizeDay(u.bands)
		d.Summary["date"] = day
		d.Summary["source"] = "Tushare daily"
		d.Summary["catalog"] = names.AsOf
		d.Summary["missingPools"] = p.Missing
		cv.describe(d.Summary)
		d.Summary["basicCount"] = len(basic.Items)
		d.Summary["dailyBasic"] = basicCoverage(day, d.ByCode, basic, basicErr)

		if basicErr != nil {
			d.Summary["basicError"] = basicErr.Error()
		}
		d.Sectors = sectors(d.Rows, false)
		return d, nil
	})
}
func checkedFloat(v string) (float64, error) {
	n, e := strconv.ParseFloat(v, 64)
	if e != nil || !finite(n) {
		return 0, fmt.Errorf("无效数值 %q", v)
	}
	return n, nil
}

// Legacy screen parameters keep their public units. Values and missing
// ordering are identical to the security table.
var legacyFields = map[string]string{"pct": "change_pct", "close": "price", "amount": "amount", "turn": "turnover", "cap": "float_mv", "ratio": "volume_ratio", "pe": "pe_ttm", "amplitude": "amplitude"}

func (x quote) screenValue(key string) any {
	switch key {
	case "vol5":
		return optionalCell(x.Vol5)
	case "ret5":
		return optionalCell(x.Ret5)
	case "level":
		return float64(x.Level)
	}
	value := (&securityRow{quote: x}).value(legacyFields[key])
	if value != nil && (key == "cap" || key == "amount") {
		return value.(float64) / 1e8
	}
	return value
}
func screen(day string, p url.Values) (obj, error) {
	builds.Add(1)
	d, e := dayFor(day)
	if e != nil {
		return nil, e
	}
	list := make([]quote, 0, len(d.Rows))
	q := strings.ToUpper(strings.TrimSpace(p.Get("q")))
	key := p.Get("sort")
	if key == "" {
		key = "amount"
	}
	rules := map[string]float64{}
	keys := append(slices.Collect(maps.Keys(legacyFields)), "vol5", "ret5", "level")
	if !slices.Contains(keys, key) {
		return nil, fmt.Errorf("不支持的排序字段")
	}
	for _, k := range keys {
		for _, s := range []string{"min", "max"} {
			if v := p.Get(s + k); v != "" {
				n, err := checkedFloat(v)
				if err != nil {
					return nil, err
				}
				rules[s+k] = n
			}
		}
	}
	pool := p.Get("pool")
	if p.Get("bin") != "" && d.Summary["binSample"] == 0 {
		return nil, fmt.Errorf("缺少涨跌分档依据")
	}
	if pool != "" && d.Pools.Rows[pool] == nil {
		return nil, fmt.Errorf("该日无 %s 池数据", pool)
	}
	if (p.Get("tag") != "" || p.Get("theme") != "") && d.Pools.ReasonError != "" {
		return nil, fmt.Errorf("涨停题材未覆盖 %s", day)
	}
	if (p.Get("tag") != "" || p.Get("theme") != "" || p.Get("minlevel") != "" || p.Get("maxlevel") != "") && d.Pools.Rows["zt"] == nil {
		return nil, fmt.Errorf("缺少涨停池，无法筛选题材或连板")
	}
	codes := map[string]bool{}
	for _, v := range strings.Split(p.Get("codes"), ",") {
		if v != "" {
			codes[full(strings.ToUpper(v))] = true
		}
	}
	var members map[string]bool
	if board := p.Get("board"); board != "" {
		members, e = boardMembers(day, board)
		if e != nil {
			return nil, e
		}
	}
	var st map[string]bool
	if p.Get("nost") == "1" {
		st, e = stockST(day)
		if e != nil {
			return nil, fmt.Errorf("%s 无法完整排除 ST：%w", day, e)
		}
	}
	var trend map[string]window
	if p.Get("study") == "1" || key == "vol5" || key == "ret5" || p.Has("minvol5") || p.Has("maxvol5") || p.Has("minret5") || p.Has("maxret5") {
		trend, e = recent(day)
		if e != nil && (key == "vol5" || key == "ret5" || p.Has("minvol5") || p.Has("maxvol5") || p.Has("minret5") || p.Has("maxret5")) {
			return nil, e
		}
	}
	for _, x := range d.Rows {
		if t, ok := trend[x.Code]; ok {
			x.Vol5, x.Ret5 = t.Vol, t.Return
		}
		if q != "" && !strings.Contains(strings.ToUpper(x.Name+" "+x.Code+" "+x.Spell), q) {
			continue
		}
		if members != nil && !members[x.Code] {
			continue
		}
		if len(codes) > 0 && !codes[x.Code] {
			continue
		}
		if s := p.Get("sector"); s != "" && x.Industry != s {
			continue
		}
		if s := p.Get("venue"); s != "" && x.Venue != s {
			continue
		}
		if s := p.Get("tag"); s != "" && !slices.Contains(tags(x.Reason), s) {
			continue
		}
		if s := p.Get("theme"); s != "" && !strings.Contains(x.Reason, s) {
			continue
		}
		if pool == "yzt" && !x.Yesterday || pool != "" && pool != "yzt" && x.Pool != pool {
			continue
		}
		if st[x.Code] {
			continue
		}
		if p.Get("above") == "1" && (x.VWAP == 0 || x.Close <= x.VWAP) {
			continue
		}
		if s := p.Get("bin"); s != "" && s != x.Bin {
			continue
		}
		ok := true
		for k, n := range rules {
			val := scalar(x.screenValue(k[3:]))
			if math.IsNaN(val) || k[:3] == "min" && val < n || k[:3] == "max" && val > n {
				ok = false
				break
			}
		}
		if ok {
			list = append(list, x)
		}
	}
	slices.SortFunc(list, func(a, b quote) int {
		c := compareTableValue(a.screenValue(key), b.screenValue(key), p.Get("order") == "asc")
		return cmp.Or(c, cmp.Compare(a.Code, b.Code))
	})
	offset, _ := strconv.Atoi(p.Get("offset"))
	limit, _ := strconv.Atoi(p.Get("limit"))
	if limit <= 0 {
		limit = 100
	}
	offset = max(0, min(len(list), offset))
	rows := []obj{}
	for _, r := range list[offset:min(len(list), offset+min(6000, limit))] {
		rows = append(rows, r.view())
	}
	return obj{"date": day, "rows": rows, "count": len(list), "stats": summarize(list), "members": len(members), "catalog": d.Catalog, "basicCount": d.Summary["basicCount"], "basicError": d.Summary["basicError"]}, nil
}
func history(days []string, code, industry string) (obj, error) {
	out := make([]obj, len(days))
	var jobs []func()
	for i, day := range days {
		jobs = append(jobs, func() {
			build := func() (obj, error) {
				d, e := dayFor(day)
				r := obj{"date": day}
				if e != nil {
					r["error"], r["sampleOnly"] = e.Error(), true
					d = &dayData{}
				}
				for k, v := range d.Summary {
					if k != "bins" && k != "basicError" {
						r[k] = v
					}
				}
				s := sentimentSummary(day)
				for _, k := range []string{"height", "ztCount", "zbCount", "dtCount", "seal", "premium", "groups", "promotion"} {
					r[k] = s[k]
				}
				if s["poolError"] != nil {
					r["poolPartial"] = true
				}
				if code != "" {
					if j, ok := d.ByCode[code]; ok {
						r["stock"] = d.Rows[j].view()
					}
				}
				if industry != "" {
					for _, x := range d.Sectors {
						if x["name"] == industry {
							r["sector"] = x
						}
					}
				}
				r["sentimentSource"] = s["source"]
				if s["sampleOnly"] == true {
					r["emotionSampleOnly"] = true
				}
				return r, nil
			}
			var r obj
			var e error
			if code == "" && industry == "" {
				r, e = memo("snapshot"+day, postTTL(day, 30*time.Minute), func() (obj, error) {
					return cached("breadth-v2"+day, postTTL(day, ttl(day)), func() (obj, error) {
						value, err := build()
						missing, _ := value["missingPools"].([]string)
						if err == nil && (value["sampleOnly"] == true || value["emotionSampleOnly"] == true || len(missing) > 0) {
							return value, fmt.Errorf("局部截面不写入历史缓存")
						}
						return value, err
					})
				})
			} else {
				r, e = build()
			}
			if e != nil && r == nil {
				r = obj{"date": day, "error": e.Error()}
			}
			out[i] = r
		})
	}
	for batch := range slices.Chunk(jobs, 5) {
		parallel(batch...)
	}
	result := obj{"date": days[0], "rows": out}
	if len(out) > 1 {
		diff := obj{}
		for _, k := range []string{"up", "down", "flat", "median", "ztCount", "zbCount", "dtCount", "height", "seal"} {
			if comparableMetric(out[0], k) && comparableMetric(out[1], k) {
				a, _ := strconv.ParseFloat(fmt.Sprint(out[0][k]), 64)
				b, _ := strconv.ParseFloat(fmt.Sprint(out[1][k]), 64)
				diff[k] = round(a-b, 2)
			}
		}
		result["change"] = diff
	}
	return result, nil
}
