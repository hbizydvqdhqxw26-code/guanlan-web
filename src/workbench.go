package main

import (
	"cmp"
	"fmt"
	studies "guanlanweb/studies"
	"maps"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"
)

type counters struct {
	sync.Mutex
	values map[string]int64
}

func (c *counters) add(key string) {
	c.Lock()
	defer c.Unlock()
	if c.values == nil {
		c.values = map[string]int64{}
	}
	c.values[key]++
}
func (c *counters) snapshot() map[string]int64 {
	c.Lock()
	defer c.Unlock()
	out := map[string]int64{}
	for k, n := range c.values {
		out[k] = n
	}
	return out
}

var webReads, datasetReads, apiAttempts, rawHits counters

// A panel requesting live data must stay on the exact quote that was rendered.
// Historical classification uses the preceding published membership in replay.
func workQuery(dates []string, day string, p url.Values) (obj, error) {
	if day == "" {
		day = dates[0]
	}
	if !slices.Contains(dates, day) {
		return nil, fmt.Errorf("无此交易日")
	}
	anchor := day
	until := cutoff(day, now())
	// A blind cursor can fall on any minute, including between the market's
	// 15-minute replay slots. Do not build a whole-market frame to open one stock.
	kind := p.Get("view")
	code := full(strings.ToUpper(p.Get("code")))
	if kind == "kline" && p.Get("board") == "" {
		// Individual bars have their own cutoff. Never require a market-wide
		// replay, a sector list, or today's cross-section for a single chart.
		v, err := stock(dates, day, code, p)
		if err != nil {
			return nil, err
		}
		if p.Has("until") || v["live"] == true {
			anchor = previousDay(dates, day)
		}
		v["anchor"], v["requested"] = anchor, now().Format(time.DateTime)
		if v["live"] == true {
			v["feed"] = feedStatus()
		}
		return v, nil
	}
	if kind == "minute" {
		args := url.Values{"period": {"1"}}
		for _, k := range []string{"asof", "until"} {
			if p.Has(k) {
				args.Set(k, p.Get(k))
			}
		}
		c, err := chartPoint(dates, day, code, args)
		if err != nil {
			return nil, err
		}
		return c.deskMinute()
	}
	if kind == "chartSearch" {
		if p.Has("asof") {
			return nil, fmt.Errorf("历史观察不能绑定实时版本")
		}
		if p.Has("until") {
			if !validEnd(p.Get("until"), replayCeiling(day)) {
				return nil, fmt.Errorf("无效历史观察时点")
			}
			until = p.Get("until")
		}
		if p.Has("until") || until < "15:00" {
			anchor = previousDay(dates, day)
		}
		if anchor == "" {
			return nil, fmt.Errorf("缺少历史证券目录")
		}
		q := strings.ToLower(strings.TrimSpace(p.Get("q")))
		names := priorNames(anchor)
		var keys []string
		for code, name := range names {
			if q != "" && strings.Contains(strings.ToLower(code+name), q) {
				keys = append(keys, code)
			}
		}
		slices.Sort(keys)
		matches := []obj{}
		for _, code := range keys[:min(len(keys), 30)] {
			matches = append(matches, obj{"code": code, "name": names[code]})
		}
		return obj{"date": day, "cutoff": until, "anchor": anchor, "rows": matches}, nil
	}
	point, err := selectDeskObservation(dates, day, p)
	if err != nil {
		return nil, err
	}
	f, formal := point.frame, point.formal
	anchor, until = point.anchor, point.until
	board := strings.ToUpper(p.Get("board"))
	// Include the actual market instant, never the time a component mounted.
	key := fmt.Sprint("desk|", day, "|", anchor, "|", until, "|", f.at, "|", p.Encode())
	if kind == "stocks" {
		key += "|" + strings.Join(volumeDates(dates, day), ",")
	}
	out, e := memo(key, postTTL(day, 5*time.Minute), func() (obj, error) {
		out := obj{"date": day, "cutoff": until, "anchor": anchor, "requested": now().Format(time.DateTime)}
		if cv, ok := f.stats["coverage"]; ok {
			out["coverage"] = cv
			out["sampleOnly"] = f.stats["sampleOnly"]
		}
		if f.stats["error"] != nil {
			out["sampleOnly"], out["error"] = true, f.stats["error"]
		}
		if f.sample != nil {
			out["at"] = f.at
			out["asOf"] = f.end
			if f.base != nil {
				out["compareFrom"] = f.base.clock
			}
		}
		switch kind {
		case "search":
			q := strings.ToLower(strings.TrimSpace(p.Get("q")))
			matches := []obj{}
			for _, r := range f.displayRows() {
				if q != "" && strings.Contains(strings.ToLower(r.Code+r.Name+r.Spell), q) {
					matches = append(matches, obj{"code": r.Code, "name": r.Name})
					if len(matches) >= 30 {
						break
					}
				}
			}
			out["rows"] = matches
		case "stocks":
			pace := point.volumePace(dates)
			var capital equityData
			if f.replay {
				var err error
				capital, err = premarket(day)
				if err != nil {
					out["shareError"] = err.Error()
				}
			}
			rows := make([]obj, 0, len(f.rows))
			for _, q := range f.displayRows() {
				if f.replay {
					q.applyFloating(capital.rows[q.Code].floating)
				}
				r := obj{"code": q.Code, "name": q.Name, "pct": q.Pct, "close": q.Close, "prev": q.Prev, "amount": q.Amount, "turn": q.Turn, "ratio": q.Ratio, "volume_ratio_rt": pace.ratio(q), "float_mv": q.Cap, "pool": q.Pool}
				if q.Industry != "" && q.Industry != "未分类" {
					r["industry"] = q.Industry
				}
				point.describePrice(q, r)
				q.describeReference(r)
				f.changes(q.Code, r)
				if !q.retained && q.High > 0 && q.Close > 0 {
					r["fromHigh"] = q.fromHighPct()
				}
				if !q.retained && q.Prev > 0 && q.High > 0 {
					r["peak"] = q.peakPct()
				}
				if q.Spell != "" {
					r["spell"] = q.Spell
				}
				rows = append(rows, r)
			}
			slices.SortFunc(rows, func(a, b obj) int { return cmp.Compare(num(b["amount"]), num(a["amount"])) })
			out["rows"] = rows
		case "boards":
			if p.Get("group") == "sw" {
				if f.replay || f.depth == nil {
					return nil, fmt.Errorf("申万指数仅支持当前实时截面")
				}
				v, e := swAt(day, f.end)
				if e != nil {
					return nil, e
				}
				out["rows"] = v
				out["source"] = "申万行业指数 rt_sw_k"
				break
			}
			if anchor != day {
				v, e := aggregateBoards(f, anchor, p.Get("group"))
				if e != nil {
					return nil, e
				}
				out["rows"] = v
				out["aggregate"] = true
				out["source"] = "dc_member " + anchor + " · 成分等权中位数，涨停按有效限价样本，成交集中度为第一大成交占比"
				break
			}
			v, e := boardQuotes(anchor, p.Get("group"))
			if e != nil {
				return nil, e
			}
			out["rows"] = v
		case "flow":
			v, e := flow(anchor, p.Get("direction"))
			if e != nil {
				return nil, e
			}
			out["rows"], out["coverage"], out["status"] = v["rows"], v["coverage"], v["status"]
		case "members":
			var set map[string]bool
			var e error
			if anchor != day {
				sets, err := memberSets(anchor)
				if err == nil {
					set = sets[board]
				}
			}
			if len(set) == 0 {
				set, e = boardMembers(anchor, board)
			}
			if e != nil {
				return nil, e
			}
			rows := []obj{}
			var funds map[string]obj
			if anchor == day {
				funds, _ = stockFunds(day)
			}
			seen := map[string]bool{}
			for _, q := range f.displayRows() {
				if !set[q.Code] {
					continue
				}
				seen[q.Code] = true
				row := obj{"code": q.Code, "name": q.Name, "price": q.Close, "change_pct": q.Pct, "amount": q.Amount, "turnover_rate": q.Turn, "volume_ratio": q.Ratio, "total_mv": q.TotalCap, "float_mv": q.Cap, "pe": q.PE, "pb": q.PB}
				official := !f.replay && q.stamp == "" && (q.Pool == "zt" || formal.Rows["zt"] != nil && formal.PoolError == "")
				if official || f.banded[q.Code] {
					row["limit_up"] = q.Pool == "zt"
				}
				q.describeReference(row)
				point.describePrice(q, row)
				f.changes(q.Code, row)
				if money := funds[q.Code]; money != nil {
					row["main_net"], row["main_net_pct"] = money["net"], money["netRatio"]
				}
				if q.Prev > 0 {
					row["change"] = q.changeAmount()
				}
				if q.Vol > 0 {
					row["volume"] = q.Vol
					row["volumeShares"] = q.Shares
				}
				rows = append(rows, row)
			}
			missing := []string{}
			for c := range set {
				if !seen[c] {
					missing = append(missing, c)
				}
			}
			slices.Sort(missing)
			status := "ok"
			if len(missing) > 0 || f.stats["sampleOnly"] == true {
				status = "partial"
			} else if len(set) == 0 {
				status = "empty"
			}
			out["missing"] = missing
			aligned := slices.DeleteFunc(slices.Clone(rows), func(r obj) bool {
				return r["updated"] == false || anchor == day && r["priceSource"] == "rt_k"
			})
			out["distribution"] = memberDistribution(aligned)
			layer, stamp := "frozen", until+":00"
			if f.sample != nil {
				stamp = f.end
				if !f.replay {
					layer = "live"
				}
			}
			out["packet"] = obj{"provider": "Tushare dc_member · " + iso(anchor) + " 成分", "layer": layer, "as_of": iso(day) + " " + stamp, "fetched_at": out["requested"], "status": status, "data": obj{"source_total": len(set), "fetched": len(rows), "rows": rows}}
			if anchor == day {
				for _, g := range []string{"industry", "concept", "primary", "detail"} {
					b, e := boardList(day, g)
					if e == nil {
						for _, r := range b["rows"].([]obj) {
							if r["code"] == board {
								out["sectorPct"] = r["pct"]
								return out, nil
							}
						}
					}
				}
			}
		case "sparks":
			codes := strings.Split(strings.ToUpper(p.Get("codes")), ",")
			if len(codes) > 40 {
				return nil, fmt.Errorf("同组最多 40 只")
			}
			data, e := peerMinutes(f, until, codes)
			if e != nil {
				return nil, e
			}
			out["series"] = data
		case "kline":
			v, e := boardDaily(board, anchor)
			if e != nil {
				return nil, e
			}
			out["bars"], out["source"] = v, "dc_daily"
		default:
			return nil, fmt.Errorf("未知工作台查询")
		}
		return out, nil
	})
	if e == nil && f.depth != nil {
		out = maps.Clone(out)
		out["feed"] = feedStatus()
	}
	return out, e
}

type deskObservation struct {
	*frame
	formal        poolSet
	anchor, until string
}

func (p *deskObservation) describePrice(q quote, row obj) {
	if p.replay {
		row["priceSource"] = "stk_mins"
		row["barThrough"] = iso(p.date) + " " + p.end
		if q.barThrough != "" {
			row["barThrough"] = q.barThrough
		}
		if q.rawMinute != "" {
			row["tradeTime"] = q.rawMinute
		}
		return
	}
	q.describeClose(p.date, row)
}

// Resolve before caching or filtering. Even a repeated request for a pinned
// version must still find that exact frame in the publication window.
func selectDeskObservation(dates []string, day string, p url.Values) (*deskObservation, error) {
	kind, anchor, until := p.Get("view"), day, cutoff(day, now())
	stamp := p.Get("asof")
	if stamp != "" && day != today() {
		return nil, fmt.Errorf("历史观察不接受实时版本")
	}
	var f *frame
	var d *dayData
	var formal poolSet
	var err error
	if p.Has("until") {
		if stamp != "" || !validEnd(p.Get("until"), replayCeiling(day)) {
			return nil, fmt.Errorf("截止时点无效")
		}
		until = p.Get("until")
		anchor = previousDay(dates, day)
		if anchor == "" {
			return nil, fmt.Errorf("缺少上一交易日")
		}
		f, err = replayFrame(day, anchor, until)
	} else if closingObservation(day, p) && (kind == "stocks" || kind == "members" || kind == "search" || kind == "table") {
		d, err = closingQuotes(day)
	} else if !(kind == "flow" && closingObservation(day, p)) && currentFeed(dates, day, p) {
		anchor = previousDay(dates, day)
		f, err = stream.read(stamp)
		if err == nil {
			if f.date != day || len(f.end) < 5 {
				return nil, fmt.Errorf("报价日不符")
			}
			until = min(until, f.end[:5])
		}
	} else if kind == "boards" || kind == "flow" || kind == "kline" {
		f = &frame{date: day}
	} else {
		d, err = dayFor(day)
	}
	if err != nil {
		if kind != "table" || stamp != "" {
			return nil, err
		}
		// A missing price set does not revoke dated listing identities.
		f = &frame{date: day, replay: p.Has("until"), stats: obj{"sampleOnly": true, "error": err.Error()}}
	} else if d != nil {
		f = &frame{identity: d.identity, date: day, rows: d.Rows, stats: d.Summary,at:d.observedAt}
		formal = d.Pools
	}
	if stamp != "" && f.at != stamp {
		return nil, fmt.Errorf("观察日与快照版本不匹配")
	}
	if anchor == "" {
		return nil, fmt.Errorf("缺少已完成交易日")
	}
	return &deskObservation{f, formal, anchor, until}, nil
}

// The drawer and the desk use the same symbol window, even if the
// market-wide replay is still building or the live feed is not warm yet.
func (c chartWindow) deskMinute() (obj, error) {
	var out obj
	if c.index {
		series, err := minuteIndex(c.code, c.day, c.until, c.live || c.anchor==c.day && c.day==today())
		if err != nil {
			return nil, err
		}
		rows := []obj{}
		for _, k := range sessionKeys(1, c.until) {
			if point := series[k]; point != nil {
				rows = append(rows, obj{"time": k, "close": point["close"]})
			}
		}
		out = obj{"date": c.day, "code": c.code, "cutoff": c.until, "rows": rows, "source": "Tushare 指数分钟"}
		if c.live {
			if c.tick.Prev > 0 {
				out["prev"] = c.tick.Prev
			}
		} else if c.previous != "" {
			if refs, err := indexSeries(c.code, c.previous); err == nil {
				out["prev"] = refs[len(refs)-1]["close"]
			}
		}
	} else {
		m, err := minuteObservation(c.day, c.code, c.until, c.live, c.anchor != c.day)
		if err != nil {
			return nil, err
		}
		out = maps.Clone(m)
		ref, source, first := c.tick.Prev, c.tick.RefSource, c.tick.FirstDay
		if !c.live {
			ref, source = stockReference(c.day, c.code)
			first = firstSession(c.code, c.day)
		}
		if ref > 0 {
			// The minute axis takes a reference, including the issue price on day one.
			out["prev"], out["referenceSource"] = ref, source
			if first {
				out["referenceKind"] = "listingDay"
			}
		}
	}
	out["anchor"], out["requested"] = c.anchor, now().Format(time.DateTime)
	if c.at != "" {
		out["at"], out["asOf"] = c.at, c.until+":00"
	}
	return out, nil
}

func boardQuotes(day, group string) ([]obj, error) {
	return memo("deskBoards"+day+group, 15*time.Minute, func() ([]obj, error) {
		var b obj
		var err error
		var flows map[string][]any
		parallel(func() { b, err = boardList(day, group) }, func() {
			flows, _ = memo("sectorFunds"+day, 15*time.Minute, func() (map[string][]any, error) {
				t, e := ts("moneyflow_ind_dc", params{"trade_date": day}, "trade_date,ts_code,name,pct_change,net_amount,net_amount_rate", ttl(day))
				if e != nil {
					return nil, e
				}
				m := map[string][]any{}
				for _, r := range t.Items {
					if str(r[0]) != day || m[str(r[1])] != nil {
						return nil, fmt.Errorf("板块资金日期或代码异常")
					}
					m[str(r[1])] = r
				}
				return m, nil
			})
		})
		if err != nil {
			return nil, err
		}
		out := []obj{}
		for _, r := range b["rows"].([]obj) {
			code := str(r["code"])
			v := obj{"indexChangePct": r["pct"], "upCount": r["up"], "downCount": r["down"], "leader": r["leader"].(obj)["name"], "share": r["red"], "count": r["moving"]}
			if m := flows[code]; m != nil && m[2] == r["name"] {
				v["mainNet"], v["mainPct"] = m[4], m[5]
			}
			out = append(out, obj{"code": strings.TrimSuffix(code, ".DC"), "name": r["name"], "quote": v})
		}
		return out, nil
	})
}

func benchmarkCode(code string) bool {
	return slices.ContainsFunc(indices, func(i [2]string) bool { return i[0] == code })
}

func boardDaily(board, day string) ([]obj, error) {
	if len(board) != 9 || !strings.HasPrefix(board, "BK") || !strings.HasSuffix(board, ".DC") {
		return nil, fmt.Errorf("板块代码无效")
	}
	return memo("boardDaily"+board+day, 30*time.Minute, func() ([]obj, error) {
		v, e := ts("dc_daily", params{"ts_code": board, "start_date": shift(day, -720), "end_date": day}, "ts_code,trade_date,close,open,high,low,change,pct_change,vol,amount,swing,turnover_rate", ttl(day))
		if e != nil {
			return nil, e
		}
		bars := []obj{}
		for _, r := range v.Items {
			if r[0] != board || len(str(r[1])) != 8 || str(r[1]) > day || num(r[2]) <= 0 || num(r[5]) <= 0 || num(r[4]) < num(r[2]) || num(r[5]) > num(r[2]) {
				return nil, fmt.Errorf("板块日线日期或价格异常")
			}
			bars = append(bars, obj{"date": r[1], "close": r[2], "open": r[3], "high": r[4], "low": r[5], "pct": r[7], "vol": r[8], "amount": r[9], "amp": r[10], "turn": r[11]})
		}
		slices.SortFunc(bars, func(a, b obj) int { return cmp.Compare(str(a["date"]), str(b["date"])) })
		for i := 1; i < len(bars); i++ {
			if bars[i]["date"] == bars[i-1]["date"] {
				return nil, fmt.Errorf("板块重复日线")
			}
		}
		series := &studies.Series{Code: board}
		for _, b := range bars {
			series.Dates = append(series.Dates, str(b["date"]))
			series.Close = append(series.Close, num(b["close"]))
			series.High = append(series.High, num(b["high"]))
			series.Low = append(series.Low, num(b["low"]))
			series.Volume = append(series.Volume, missingNumber(b["vol"]))
		}
		if err := deskLines(series, bars); err != nil {
			return nil, err
		}
		return bars, nil
	})
}

// Batch only the requested visible stocks and retain the source timestamps.
// In-session fallback is bounded when the bulk archive has not been published.
func peerMinutes(f *frame, until string, codes []string) (obj, error) {
	day := f.date
	quotes := map[string]float64{}
	for _, q := range f.rows {
		if q.Prev > 0 && finite(q.Prev) {
			quotes[q.Code] = q.Prev
		}
	}
	slices.Sort(codes)
	if len(slices.Compact(slices.Clone(codes))) != len(codes) {
		return nil, fmt.Errorf("重复证券")
	}
	grid := map[string]map[string]obj{}
	for _, c := range codes {
		if !validCode.MatchString(c) {
			return nil, fmt.Errorf("无效代码 %s", c)
		}
		grid[c] = map[string]obj{}
	}
	times := sessionKeys(1, until)
	if len(times) == 0 {
		return nil, fmt.Errorf("未到首个交易分钟")
	}
	errs := map[string]string{}
	add := func(code, k string, close any) {
		price := num(close)
		if !finite(price) || price <= 0 {
			return
		}
		point := obj{"time": k, "price": price}
		if prev, ok := quotes[code]; ok {
			point["pct"] = pct(price, prev)
		}
		grid[code][k] = point
	}
	for batch := range slices.Chunk(codes, batchSize(len(times))) {
		t, e := ts("stk_mins", params{"ts_code": strings.Join(batch, ","), "freq": "1min", "start_date": iso(day) + " 09:30:00", "end_date": iso(day) + " " + until + ":00"}, "ts_code,trade_time,close", ttl(day))
		if e != nil {
			for _, c := range batch {
				errs[c] = "该批未返回分钟"
			}
			continue
		}
		for _, r := range t.Items {
			code, stamp := str(r[0]), str(r[1])
			if len(stamp) != 19 || stamp[:10] != iso(day) || !slices.Contains(batch, code) || stamp[16:] != ":00" {
				return nil, fmt.Errorf("同组分钟日期或证券不符")
			}
			k := stamp[11:16]
			if !slices.Contains(times, k) || grid[code][k] != nil {
				return nil, fmt.Errorf("同组分钟重复或越界")
			}
			add(code, k, r[2])
		}
	}
	if !f.replay && f.end != "" {
		n := 0
		for _, c := range codes {
			if len(grid[c]) > 0 || n >= 8 {
				continue
			}
			n++
			if v, e := intraday(day, c, until, !f.replay && day==today()); e == nil {
				for _, r := range v["rows"].([]obj) {
					k := str(r["time"])
					if slices.Contains(times, k) {
						add(c, k, r["close"])
					}
				}
			}
		}
	}
	items := []obj{}
	for _, c := range codes {
		points := []obj{}
		for _, k := range times {
			if v := grid[c][k]; v != nil {
				points = append(points, v)
			}
		}
		if len(points) == 0 {
			errs[c] = "分钟缺失"
			continue
		}
		delete(errs, c)
		if len(points) < len(times) {
			errs[c] = fmt.Sprintf("%d/%d 分钟", len(points), len(times))
		}
		item := obj{"code": strings.ToLower(c[7:]) + c[:6], "date": iso(day), "points": points, "provider": "Tushare"}
		if prev, ok := quotes[c]; ok {
			item["pre_close"] = prev
		}
		items = append(items, item)
	}
	return obj{"items": items, "errors": errs, "trade_date": iso(day), "fetched_at": now().Format(time.DateTime)}, nil
}

// Match the seven bands of the constituent view. Keep membership on the row
// so that sorting the table cannot change the drill-down population.
func memberDistribution(rows []obj) obj {
	bins := [7]int{}
	values := []float64{}
	for _, r := range rows {
		if r["change_pct"] == nil {
			continue
		}
		v := num(r["change_pct"])
		i := 6
		switch {
		case v < -7:
			i = 0
		case v < -3:
			i = 1
		case v < 0:
			i = 2
		case v == 0:
			i = 3
		case v <= 3:
			i = 4
		case v <= 7:
			i = 5
		}
		bins[i]++
		r["band"] = i
		values = append(values, v)
	}
	n := len(values)
	var median any
	if n > 0 {
		median = medianPct(values)
	}
	return obj{"bins": bins, "known": n, "missing": len(rows) - n, "up": bins[4] + bins[5] + bins[6], "down": bins[0] + bins[1] + bins[2], "flat": bins[3], "median": median}
}
