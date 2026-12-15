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
	f := point.frame
	anchor, until = point.anchor, point.until
	if kind == "boards" || kind == "members" {
		anchor = point.membershipDate()
	}
	board := strings.ToUpper(p.Get("board"))
	// Include the actual market instant, never the time a component mounted.
	key := fmt.Sprint("desk|", day, "|", anchor, "|", until, "|", f.at, "|", f.received, "|", p.Encode())
	if kind == "stocks" {
		book, _ := openHistory()
		key += "|" + strings.Join(volumeDates(dates, day), ",") + "|" + book.key()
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
		if kind == "boards" || kind == "members" || kind == "stocks" || kind == "flow" {
			out["quoteVersion"] = point.version()
		}
		if f.sample != nil {
			out["at"] = f.at
			out["asOf"] = f.end
			if f.base != nil {
				out["compareFrom"] = f.base.clock
			}
		}
		switch kind {
		case "search", "stocks":
			search := strings.ToUpper(strings.TrimSpace(p.Get("q")))
			if kind == "search" && search == "" {
				out["rows"] = []obj{}
				if point.live() {
					out["asof"] = point.at
				}
				break
			}
			t, e := point.section()
			if e != nil {
				return nil, e
			}
			if point.live() {
				out["asof"] = point.at
			}
			spec := tableRequest{fields: []string{"name", "industry", "float_mv", "turnover", "volume_ratio", "volume_ratio_rt"}}
			if kind == "search" {
				spec.fields = []string{"name"}
			}
			choices := t.selectRows(dates, slices.Collect(maps.Keys(t.u.listed)), spec, search, out)
			rows := make([]obj, 0, len(choices))
			if kind == "search" {
				for _, r := range choices[:min(30, len(choices))] {
					rows = append(rows, obj{"code": r.Code, "name": r.Name})
				}
			} else {
				slices.SortFunc(choices, func(a, b *securityRow) int {
					return cmp.Or(compareTableValue(a.value("amount"), b.value("amount"), false), cmp.Compare(a.Code, b.Code))
				})
				for _, r := range choices {
					rows = append(rows, t.deskRow(r, false))
				}
			}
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
			t, e := point.section()
			if e != nil {
				return nil, e
			}
			v, e := aggregateBoards(t.boardFrame(), anchor, p.Get("group"))
			if e != nil {
				return nil, e
			}
			out["rows"], out["aggregate"] = v, true
			out["source"] = "dc_member " + anchor + " · 有效涨幅中位数，上涨占比含平盘"
			if !point.live() && !f.replay {
				published, _ := boardQuotes(day, p.Get("group"))
				byCode := map[string]obj{}
				for _, r := range published {
					byCode[str(r["code"])] = r["quote"].(obj)
				}
				for _, r := range v {
					info := byCode[str(r["code"])]
					for _, k := range []string{"indexChangePct", "mainNet", "mainPct", "leader"} {
						if info[k] != nil {
							r["quote"].(obj)[k] = info[k]
						}
					}
				}
			}
		case "flow":
			v, e := point.flowRows(dates, p.Get("direction"))
			if e != nil {
				return nil, e
			}
			out["anchor"] = v["anchor"]
			out["rows"], out["coverage"], out["status"] = v["rows"], v["coverage"], v["status"]
		case "members":
			set, e := point.memberSet(board)
			if e != nil {
				return nil, e
			}
			t, e := point.section()
			if e != nil {
				return nil, e
			}
			fields := []string{"name", "turnover", "volume_ratio", "total_mv", "float_mv", "pe_ttm", "pb", "is_zt", "in_zt", "main_net", "main_net_pct"}
			choices := t.selectRows(dates, slices.Sorted(maps.Keys(set)), tableRequest{fields: fields}, "", out)
			rows := make([]obj, 0, len(choices))
			missing := []string{}
			for _, r := range choices {
				row := t.deskRow(r, true)
				if r.Close <= 0 || r.retained {
					missing = append(missing, r.Code)
				}
				rows = append(rows, row)
			}
			if point.live() {
				out["asof"] = point.at
			}
			status := "ok"
			if len(missing) > 0 {
				status = "partial"
			} else if len(set) == 0 {
				status = "empty"
			}
			out["missing"] = missing
			dist := memberDistribution(rows)
			out["distribution"] = dist
			if dist["missing"] != 0 {
				status = "partial"
			}
			layer, stamp := "frozen", until+":00"
			if f.sample != nil {
				stamp = f.end
				if !f.replay {
					layer = "live"
				}
			}
			out["packet"] = obj{"provider": "Tushare dc_member · " + iso(anchor) + " 成分", "layer": layer, "as_of": iso(day) + " " + stamp, "fetched_at": out["requested"], "status": status, "data": obj{"source_total": len(set), "fetched": len(rows) - len(missing), "rows": rows}}
			if !point.live() && !f.replay {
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
	anchor, until, memberDay string
}

func (p *deskObservation) version() string {
	if p.live() {
		return p.at
	}
	return contentID(toJSON([]any{p.date, p.until, p.received, p.at, p.stats}))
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
	} else if closingObservation(day, p) && kind != "kline" && p.Get("group") != "sw" {
		d, err = closingQuotes(day)
	} else if currentFeed(dates, day, "", p) {
		anchor = previousDay(dates, day)
		f, err = stream.read(stamp)
		if err == nil {
			if f.date != day || len(f.end) < 5 {
				return nil, fmt.Errorf("报价日不符")
			}
			until = min(until, f.end[:5])
		}
	} else if kind == "kline" {
		f = &frame{date: day}
	} else {
		d, err = dayFor(day)
	}
	if err != nil {
		if (kind != "table" && kind != "stocks" && kind != "members" && kind != "search" && kind != "boards" && kind != "flow") || stamp != "" {
			return nil, err
		}
		// A missing price set does not revoke dated listing identities.
		f = &frame{date: day, replay: p.Has("until"), stats: obj{"sampleOnly": true, "error": err.Error()}}
	} else if d != nil {
		f = &frame{received: d.received, end: d.observedEnd, identity: d.identity, date: day, rows: d.Rows, stats: d.Summary, at: d.observedAt}
	}
	if stamp != "" && f.at != stamp {
		return nil, fmt.Errorf("观察日与快照版本不匹配")
	}
	if anchor == "" {
		return nil, fmt.Errorf("缺少已完成交易日")
	}
	point := &deskObservation{frame: f, anchor: anchor, until: until}
	if (kind == "boards" || kind == "members" || p.Get("board") != "") && anchor == day && day == today() && p.Get("group") != "sw" {
		if sets, e := memberSets(day); e != nil || len(sets) == 0 {
			if prev := previousDay(dates, day); prev != "" {
				if prior, e := memberSets(prev); e == nil && len(prior) > 0 {
					point.memberDay = prev
				}
			}
		}
	}
	return point, nil
}

// The drawer and the desk use the same symbol window, even if the
// market-wide replay is still building or the live feed is not warm yet.
func (c chartWindow) deskMinute() (obj, error) {
	var out obj
	if c.index {
		series, err := minuteIndex(c.code, c.day, c.until, c.live || c.anchor == c.day && c.day == today())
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
			first = listingSession(c.code, c.day, "")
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
		out["at"] = c.at
		if rows, ok := out["rows"].([]obj); ok && len(rows) > 0 {
			out["asOf"] = str(rows[len(rows)-1]["time"]) + ":00"
		}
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
			leader, _ := r["leader"].(obj)
			v := obj{"indexChangePct": r["pct"], "upCount": r["up"], "downCount": r["down"], "leader": leader["name"], "share": r["red"], "count": r["moving"]}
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
	// A board may ask the live single-code endpoint for a bounded
	// subset only if the batched history did not supply any points.
	liveBudget := 8
	for batch := range slices.Chunk(codes, batchSize(len(times))) {
		keys := stockMinutes(batch, day, 1)
		assets, _, _ := readMinuteAssets(keys, minuteRead{from: "09:30", through: until, batch: true})
		for i, k := range keys {
			t, _ := k.view(assets[i], until)
			if len(t.Items) == 0 && liveBudget > 0 && !f.replay && f.end != "" && day == today() {
				liveBudget--
				t, _, _ = readMinuteDay(k.code, day, until, true, false)
			}
			for _, r := range t.Items {
				add(k.code, str(r[1])[11:16], r[5])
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
		if r["comparable"] == false || !numberPresent(r["change_pct"]) {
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
		median = round(medianPct(values), 4)
	}
	var share any
	if n > 0 {
		share = round(float64(bins[4]+bins[5]+bins[6])*100/float64(n), 2)
	}
	return obj{"share": share, "bins": bins, "known": n, "missing": len(rows) - n, "up": bins[4] + bins[5] + bins[6], "down": bins[0] + bins[1] + bins[2], "flat": bins[3], "median": median}
}
