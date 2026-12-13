package main

import (
	"cmp"
	"fmt"
	"maps"
	"math"
	"net/url"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"
)

type quote struct {
	stamp                                                string
	RefSource                                            string
	FirstDay, NoPct                                      bool
	Ret5, Vol5                                           *float64
	Code, Name, Industry, Venue, Spell, Reason, Pool     string
	Open, High, Low, Close, Prev, Pct, Vol, Amount, VWAP float64
	Level, Bin                                           int
	Yesterday                                            bool
	Turn, Ratio, Cap, TotalCap, PE, PB                   *float64
}
type dayData struct {
	Rows    []quote
	ByCode  map[string]int
	Summary obj
	Sectors []obj
	Pools   poolSet
	Catalog string
}

// OHLC and traded volume do not require a previous price. A listing-day
// comparison uses a published trading reference, never a fictitious last close.
func (q *quote) basis(u *universe, raw any, rt bool) {
	q.Prev, q.RefSource = u.reference(q.Code, raw, rt)
	q.FirstDay = u.first[q.Code]
	q.NoPct = q.Prev <= 0
	if !q.NoPct {
		q.Pct = round((q.Close/q.Prev-1)*100, 4)
	}
}
func (q quote) describeReference(r obj) {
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
		delete(r, "prev")
		delete(r, "preClose")
		r["referenceKind"] = "listingDay"
		r["referencePrice"] = q.Prev
	} else if q.RefSource == "stk_limit.pre_close" {
		delete(r, "prev")
		delete(r, "preClose")
		r["referenceKind"] = "tradingReference"
		r["referencePrice"] = q.Prev
	}
}
func (q quote) describeClose(day string, r obj) {
	if q.stamp != "" {
		r["priceSource"], r["tradeTime"] = "rt_k", iso(day)+" "+q.stamp
	} else if q.Open > 0 {
		r["priceSource"] = "daily"
	}
}

func (q quote) view() obj {
	v := obj{"ret5": q.Ret5, "vol5": q.Vol5, "code": q.Code, "name": q.Name, "industry": q.Industry, "market": q.Venue, "open": q.Open, "high": q.High, "low": q.Low, "close": q.Close, "pct": q.Pct, "prev": q.Prev, "amount": q.Amount, "vol": q.Vol, "level": q.Level, "pool": q.Pool, "turn": q.Turn, "cap": q.Cap, "float_mv": q.Cap, "total_mv": q.TotalCap, "ratio": q.Ratio, "pe": q.PE, "pb": q.PB, "reason": q.Reason, "yesterday": q.Yesterday}
	q.describeReference(v)
	if q.Vol > 0 {
		v["volumeShares"] = math.Round(q.Vol * 100)
	}
	if q.VWAP > 0 {
		v["vwap"] = round(q.VWAP, 4)
		v["above"] = q.Close > q.VWAP
	}
	if q.Prev > 0 {
		v["amplitude"] = round((q.High-q.Low)*100/q.Prev, 2)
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
func summarize(rows []quote) obj {
	var up, down, above, valid, amountCount int
	var amount, mean float64
	counts := make([]int, 11)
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
		counts[q.Bin]++
	}
	n := len(change)
	v := obj{"traded": len(rows), "up": up, "down": down, "flat": n - up - down, "total": n, "amount": math.Round(amount), "above": above, "valid": valid, "bins": msBreadthBins(counts)}
	v["amountCount"] = amountCount
	if amountCount == 0 {
		delete(v, "amount")
	}
	if n > 0 {
		sort.Float64s(change)
		v["median"] = round((change[(n-1)/2]+change[n/2])/2, 2)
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
func priceCoverage(m obj) bool {
	if m["beforeClose"] == true {
		return false
	}
	if m["sampleOnly"] != true {
		return true
	}
	c, ok := m["coverage"].(coverage)
	return ok && c.Expected > 0 && c.State != "pending" && len(c.WaitingVenues) == 0 && int(numeric(m["traded"]))+c.NoTrade == c.Expected
}
func comparisonFields(m obj) obj {
	v := maps.Clone(m)
	full := priceCoverage(m)
	if !full || m["traded"] != nil && numeric(m["total"]) != numeric(m["traded"]) {
		for _, k := range []string{"median", "mean", "red", "up", "down", "flat", "ratio", "bins"} {
			delete(v, k)
		}
	}
	if !full || m["amountCount"] != nil && numeric(m["amountCount"]) != numeric(m["traded"]) {
		delete(v, "amount")
	}
	if !full || m["valid"] != nil && numeric(m["valid"]) != numeric(m["traded"]) {
		delete(v, "abovePct")
	}
	return v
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
func dayFor(day string) (*dayData, error) {
	return memo("day"+day, postTTL(day, 25*time.Minute), func() (*dayData, error) {
		var daily, basic table
		var cv coverage
		var u *universe
		var names directory
		var p poolSet
		var err, metaErr, basicErr error
		parallel(func() {
			daily, cv, err = observedDaily(day)
			if err == nil {
				u, err = identities(day)
			}
		},
			func() { names, metaErr = catalog() }, func() { p = pools(day) }, func() {
				basic, basicErr = basicData(day)
			})
		if err != nil {
			return nil, err
		}
		if metaErr != nil {
			return nil, metaErr
		}
		if basicErr != nil {
			basic = table{}
		}
		builds.Add(1)
		d := &dayData{ByCode: map[string]int{}, Pools: p, Catalog: names.AsOf, Rows: make([]quote, 0, len(daily.Items))}

		for _, r := range daily.Items {
			c := str(r[0])
			if _, ok := d.ByCode[c]; ok || len(c) != 9 || str(r[1]) != day {
				return nil, fmt.Errorf("日线日期或代码异常 %s", c)
			}
			s := names.Names[c]
			if s.Market == "" {
				switch {
				case strings.HasSuffix(c, ".BJ"):
					s.Market = "北交所"
				case strings.HasPrefix(c, "30"):
					s.Market = "创业板"
				case strings.HasPrefix(c, "68"):
					s.Market = "科创板"
				default:
					s.Market = "主板"
				}
			}
			if s.Name == "" {
				s.Name = p.Names[c]
			}
			if s.Industry == "" {
				s.Industry = "未分类"
			}
			q := quote{Code: c, Name: s.Name, Industry: s.Industry, Venue: s.Market, Spell: s.Spell, Open: num(r[2]), High: num(r[3]), Low: num(r[4]), Close: num(r[5]), Vol: num(r[8]), Amount: num(r[9]) * 1000}
			q.basis(u, r[6], false)
			if !q.NoPct && numberPresent(r[7]) && math.Abs(num(r[7])-q.Pct) < 0.0001 {
				q.Pct = num(r[7])
			}
			q.VWAP, _ = CalcDailyVWAP(q.Amount, q.Vol, q.Low, q.High)
			d.ByCode[c] = len(d.Rows)
			d.Rows = append(d.Rows, q)
		}
		for _, r := range basic.Items {
			if i, ok := d.ByCode[str(r[0])]; ok && str(r[1]) == day {
				q := &d.Rows[i]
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
					if q.Turn == nil && v.Hs > 0 {
						q.Turn = &v.Hs
					}
				}
			}
		}
		for i := range d.Rows {
			q := &d.Rows[i]
			q.Bin = msBreadthBinIndex(q.Pct, q.Pool == "zt", q.Pool == "dt")
		}
		d.Summary = summarize(d.Rows)
		d.Summary["date"] = day
		d.Summary["source"] = "Tushare daily"
		d.Summary["catalog"] = names.AsOf
		d.Summary["missingPools"] = p.Missing
		d.Summary["coverage"] = cv
		d.Summary["sampleOnly"] = cv.err() != nil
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
func byField(x quote, k string) float64 {
	switch k {
	case "vol5":
		if x.Vol5 != nil {
			return *x.Vol5
		}
	case "ret5":
		if x.Ret5 != nil {
			return *x.Ret5
		}
	case "pct":
		if x.NoPct {
			return math.NaN()
		}
		return x.Pct
	case "close":
		return x.Close
	case "amount":
		if x.Amount > 0 {
			return x.Amount / 1e8
		}
	case "level":
		return float64(x.Level)
	case "turn":
		if x.Turn != nil {
			return *x.Turn
		}
	case "cap":
		if x.Cap != nil {
			return *x.Cap / 1e8
		}
	case "ratio":
		if x.Ratio != nil {
			return *x.Ratio
		}
	case "pe":
		if x.PE != nil {
			return *x.PE
		}
	case "amplitude":
		if x.Prev > 0 {
			return 100 * (x.High - x.Low) / x.Prev
		}
	}
	return math.NaN()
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
	keys := []string{"vol5", "ret5", "pct", "amount", "close", "turn", "ratio", "level", "cap", "pe", "amplitude"}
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
		if p.Get("nost") == "1" && (strings.Contains(strings.ToUpper(x.Name), "ST") || x.Name == "") {
			continue
		}
		if p.Get("above") == "1" && (x.VWAP == 0 || x.Close <= x.VWAP) {
			continue
		}
		if s := p.Get("bin"); s != "" && (x.NoPct || s != msBreadthBinDefs[x.Bin].key) {
			continue
		}
		ok := true
		for k, n := range rules {
			val := byField(x, k[3:])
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
		x, y := byField(a, key), byField(b, key)
		if math.IsNaN(x) != math.IsNaN(y) {
			if math.IsNaN(x) {
				return 1
			}
			return -1
		}
		c := cmp.Compare(y, x)
		if p.Get("order") == "asc" {
			c = -c
		}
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
				if e != nil {
					return nil, e
				}
				r := obj{"date": day}
				for k, v := range d.Summary {
					if k != "bins" && k != "basicError" {
						r[k] = v
					}
				}
				s := sentimentSummary(day)
				for _, k := range []string{"height", "ztCount", "zbCount", "dtCount", "seal", "premium", "groups", "promotion"} {
					r[k] = s[k]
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
				if r["sampleOnly"] == true {
					return r, fmt.Errorf("日线为局部样本，不固定历史统计")
				}
				if len(d.Pools.Missing) > 0 {
					return r, fmt.Errorf("部分涨跌停池缺失")
				}
				return r, nil
			}
			var r obj
			var e error
			if code == "" && industry == "" {
				r, e = memo("snapshot"+day, postTTL(day, 30*time.Minute), func() (obj, error) { return cached("breadth-v1"+day, postTTL(day, ttl(day)), build) })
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
	if len(out) > 1 && out[0]["error"] == nil && out[1]["error"] == nil {
		a0, a1 := comparisonFields(out[0]), comparisonFields(out[1])
		diff := obj{}
		for _, k := range []string{"up", "down", "flat", "median", "ztCount", "zbCount", "dtCount", "height", "seal"} {
			if a0[k] != nil && a1[k] != nil {
				a, _ := strconv.ParseFloat(fmt.Sprint(out[0][k]), 64)
				b, _ := strconv.ParseFloat(fmt.Sprint(out[1][k]), 64)
				diff[k] = round(a-b, 2)
			}
		}
		result["change"] = diff
	}
	return result, nil
}
