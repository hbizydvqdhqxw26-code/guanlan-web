package main

import (
	"cmp"
	"encoding/json"
	"fmt"
	"math"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	studies "guanlanweb/studies"
)

type chartWindow struct {
	at, next, previous                       string
	tick                                     quote
	code, day, anchor, until, period, adjust string
	live, index                              bool
}
type chartSeries struct {
	// Read-only full prefix for chart, desk and subsequent scans.
	input              *studies.Series
	factorDate, adjust string
	generation         int64
	bars               []studies.BarInput
	rows               []studies.SourceIndicatorRow
	source, note       string
	rawTimes           map[string]string
	minuteTime         string
	minuteClose        float64
}

func chartPoint(dates []string, day, code string, p url.Values) (chartWindow, error) {
	if day == "" {
		day = dates[0]
	}
	c := chartWindow{day: day, code: code, anchor: day, until: cutoff(day, now()), period: p.Get("period"), adjust: p.Get("adj"), index: benchmarkCode(code) || code == "000300.SH"}
	if !slices.Contains(dates, day) || !validCode.MatchString(code) {
		return c, fmt.Errorf("请指定有效交易日及证券代码")
	}
	switch c.period {
	case "", "D":
		c.period = "101"
	case "W":
		c.period = "102"
	case "M":
		c.period = "103"
	}
	if c.adjust == "raw" {
		c.adjust = "none"
	}
	if c.adjust == "" {
		c.adjust = "qfq"
		if c.index || c.minute() {
			c.adjust = "none"
		}
	}
	if !slices.Contains([]string{"101", "102", "103", "1", "5", "15", "30", "60"}, c.period) || !slices.Contains([]string{"none", "qfq", "hfq"}, c.adjust) {
		return c, fmt.Errorf("不支持的周期或复权")
	}
	if (c.index || c.minute()) && c.adjust != "none" {
		return c, fmt.Errorf("分钟与指数仅提供原价")
	}
	c.previous = previousDay(dates, day)
	if i := slices.Index(dates, day); i > 0 {
		c.next = dates[i-1]
	} else if c.period == "102" || c.period == "103" {
		if t, e := tradingDays(); e == nil {
			for _, r := range t.Items {
				if d := str(r[0]); d > day && (c.next == "" || d < c.next) {
					c.next = d
				}
			}
		}
	}
	c.live = symbolFeed(dates, day, code, p)
	if p.Has("until") {
		if p.Has("asof") || !validEnd(p.Get("until"), replayCeiling(day)) {
			return c, fmt.Errorf("无效回放时点")
		}
		c.until = p.Get("until")
	} else if c.live || p.Has("asof") {
		if !c.live {
			return c, fmt.Errorf("历史观察不接受实时快照")
		}
		f, e := stream.read(p.Get("asof"))
		if e != nil {
			// A cold quote feed cannot invalidate completed sessions. Never
			// substitute a different frame for an explicitly pinned version.
			if p.Has("asof") {
				return c, e
			}
		} else {
			if closingObservation(day, p) && !c.index && !slices.ContainsFunc(f.rows, func(q quote) bool { return q.Code == code }) {
				if last, err := latest(); err == nil && last.date == day {
					f = last
				}
			}
			if err := c.bindFrame(f); err != nil {
				return c, err
			}
		}
	}
	// An older stock tick must not cut off independent historical minutes.
	if c.period == "1" && closingObservation(day, p) {
		c.until = "15:00"
	}
	if p.Has("until") || c.live {
		c.anchor = c.previous
		if c.anchor == "" {
			return c, fmt.Errorf("没有上一交易日")
		}
	}
	return c, nil
}
func (c chartWindow) minute() bool { return len(c.period) < 3 }
func positiveField(v any) float64 {
	if n := missingNumber(v); finite(n) && n > 0 {
		return n
	}
	return math.NaN()
}
func missingNumber(v any) float64 {
	if x, ok := v.(float64); ok {
		return x
	}
	return math.NaN()
}
func lineNumber(v float64) any {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return nil
	}
	return v
}

// Missing fields remain independent. A contradictory range cannot
// identify which price is wrong, so quarantine only that candle.
func checkPrices(b *studies.BarInput) {
	for _, p := range []*float64{&b.RawOpen, &b.RawHigh, &b.RawLow, &b.RawClose} {
		if !finite(*p) || *p <= 0 {
			*p = math.NaN()
		}
	}
	badHigh, badLow := invalidExtremes(b.RawOpen, b.RawHigh, b.RawLow, b.RawClose)
	if badHigh {
		b.RawHigh = math.NaN()
	}
	if badLow {
		b.RawLow = math.NaN()
	}
}

func scaleBar(b *studies.BarInput, ratio float64) {
	b.Open = b.RawOpen * ratio
	b.Close = b.RawClose * ratio
	b.Low = b.RawLow * ratio
	b.High = b.RawHigh * ratio
	b.HasAvgPrice = true
	b.AvgPrice = math.NaN()
	if avg, ok := studies.CalcDailyVWAP(b.Amount, b.Volume, b.RawLow, b.RawHigh); ok {
		b.AvgPrice = avg * ratio
	}
}
func chartTable(api string, p params, fields, anchor string) (table, error) {
	return memo("chart-table:"+api+string(toJSON(p))+fields, postTTL(anchor, 20*time.Minute), func() (table, error) {
		return ts(api, p, fields, postTTL(anchor, ttl(anchor)))
	})
}

func rawChartBar(r []any, index bool) studies.BarInput {
	d := str(r[1])
	b := studies.BarInput{Date: iso(d), RawOpen: num(r[2]), RawHigh: num(r[3]), RawLow: num(r[4]), RawClose: num(r[5]), PrevClose: missingNumber(r[6]), Volume: positiveField(r[8]), Amount: dailyYuan(positiveField(r[9])), Turnover: math.NaN()}
	if !index {
		b.PrevClose, b.ReferenceSource = reference(r[6], false, 0)
		b.UnverifiedPrevClose = !(b.PrevClose > 0)
		if b.UnverifiedPrevClose {
			b.PrevClose = math.NaN()
		}
	}
	checkPrices(&b)
	return b
}

// The fixed prefix, including corporate actions, is independent of visible page count.
func (c chartWindow) daily() (chartSeries, error) {
	feed := "daily"
	if c.index {
		feed = "index_daily"
	}
	out := chartSeries{source: "Tushare " + feed}
	end := c.anchor
	var dynamic studies.BarInput
	var dynamicFeed string
	var intradayErr, loadErr error
	var fac map[string]float64
	var missing int
	book, err := openHistory()
	if err != nil {
		return out, err
	}
	indexed := !c.index && book.covered(end) && dateID(c.previous) <= book.last()
	parallel(func() {
		if c.day != end {
			dynamic, dynamicFeed, intradayErr = c.developingBar()
		}
	}, func() {
		if indexed {
			fac, missing, loadErr = c.indexedBars(&out, book)
		} else {
			fac, missing, loadErr = c.legacyBars(&out, feed)
		}
	})
	if loadErr != nil && !(dynamicFeed != "" && strings.Contains(loadErr.Error(), "暂无记录")) {
		return out, loadErr
	}
	if intradayErr != nil {
		out.note += "未合成当日柱：" + intradayErr.Error() + "。"
	}
	if fac == nil {
		fac = map[string]float64{}
	}
	if dynamicFeed != "" {
		if c.index {
			if len(out.bars) > 0 {
				dynamic.PrevClose = out.bars[len(out.bars)-1].RawClose
			}
		}
		out.bars = append(out.bars, dynamic)
		out.source += " + " + dynamicFeed
		if _, note, partial := strings.Cut(dynamicFeed, " · "); partial {
			out.note += note + "。"
		}
		if dynamic.UnverifiedPrevClose {
			out.note += "缺交易参考价，涨跌幅留空。"
		}
		if !c.index && math.IsNaN(dynamic.Volume) {
			out.note += "缺成交量，量指标留空。"
		}
		if math.IsNaN(dynamic.Amount) {
			out.note += "缺成交额，成交均价留空。"
		}
	}
	if len(out.bars) == 0 {
		return out, fmt.Errorf("窗口无成交")
	}
	c.scaleDaily(&out, fac)
	// An alternate trading reference is not evidence about a missing factor.
	if !c.index && c.period == "101" {
		for i := range out.bars {
			b := &out.bars[i]
			if !b.UnverifiedPrevClose || !finite(b.RawClose) {
				continue
			}
			day := strings.ReplaceAll(b.Date, "-", "")
			if day > end {
				continue
			}
			if ref, source := stockReference(day, c.code); ref > 0 {
				b.PrevClose, b.ReferenceSource, b.UnverifiedPrevClose = ref, source, false
			}
		}
	}
	last := strings.ReplaceAll(out.bars[len(out.bars)-1].Date, "-", "")
	if last != c.day {
		out.note += "末笔成交日 " + iso(last) + "，观察日缺行情或停牌。"
	}

	if !c.index && missing > 0 {
		out.note += fmt.Sprintf("%d 根缺换手，依赖项留空。", missing)
	}
	if c.period != "101" {
		out.bars = aggregateChart(out.bars, c.period)
		out.source += " 聚合"
		out.note += "聚合周期不计算日换手。"
	}
	return out, nil
}

// Resolve the basis for the entire legal prefix before scaling any price.
// Only the adjacent session's published trading reference can corroborate
// a missing last factor. A suspension, a listing or a bad factor is not proof.
func (c chartWindow) scaleDaily(out *chartSeries, fac map[string]float64) {
	out.adjust = c.adjust
	key := func(b studies.BarInput) string { return strings.ReplaceAll(b.Date, "-", "") }
	n := len(out.bars)
	if out.adjust != "none" {
		last := out.bars[n-1]
		if _, reported := fac[c.day]; !reported && n >= 2 && !c.tick.FirstDay && key(last) == c.day && key(out.bars[n-2]) == c.previous &&
			fac[c.previous] > 0 && !last.UnverifiedPrevClose && last.PrevClose > 0 && last.PrevClose == out.bars[n-2].RawClose {
			fac[c.day] = fac[c.previous]
			out.note += "当日交易参考价与上一交易日原收盘价一致，沿用上一日因子。"
		}
		for _, b := range out.bars {
			if !(fac[key(b)] > 0) {
				out.adjust = "none"
				out.note = "复权因子未知（" + b.Date + "），全段显示不复权行情。" + out.note
				break
			}
		}
	}
	base := 1.
	if out.adjust == "qfq" {
		out.factorDate = key(out.bars[n-1])
		if fac[c.day] > 0 {
			out.factorDate = c.day
		}
		base = fac[out.factorDate]
	}
	if out.adjust != "none" {
		out.source += " × adj_factor"
	}
	for i := range out.bars {
		b := &out.bars[i]
		ratio := 1.
		if out.adjust != "none" {
			ratio = fac[key(*b)] / base
		}
		scaleBar(b, ratio)
		if c.index {
			b.AvgPrice = math.NaN()
		}
	}
}

func aggregateChart(input []studies.BarInput, period string) []studies.BarInput {
	var out []studies.BarInput
	last := ""
	for _, b := range input {
		key := periodKey(b.Date, period)
		if key != last {
			// 周月涨跌取上一周期收盘，与首个交易日的参考价无关。
			b.UnverifiedPrevClose = false
			b.Turnover = math.NaN()
			b.HasAvgPrice = true
			b.AvgPrice = math.NaN()
			if len(out) > 0 {
				b.PrevClose = out[len(out)-1].Close
			} else {
				b.PrevClose = math.NaN()
			}
			b.RawOpen, b.RawHigh, b.RawLow, b.RawClose = math.NaN(), math.NaN(), math.NaN(), math.NaN()
			out = append(out, b)
			last = key
			continue
		}
		r := &out[len(out)-1]
		r.High = max(r.High, b.High)
		r.Low = min(r.Low, b.Low)
		r.Close = b.Close
		r.Date = b.Date
		r.Volume += b.Volume
		r.Amount += b.Amount
	}
	return out
}

const chartMinuteFields = "ts_code,trade_time,open,high,low,close,vol,amount"

func (c chartWindow) minutes() (chartSeries, error) {
	step, _ := strconv.Atoi(c.period)
	days := map[int]int{1: 26, 5: 135, 15: 370, 30: 680, 60: 1090}[step]
	feed := "stk_mins"
	if c.index {
		feed = "idx_mins"
	}
	out := chartSeries{source: "Tushare " + feed, adjust: "none"}
	end, limit := c.day, c.until
	directDay := c.live || (c.anchor != c.day && daySequence(c.day, c.until))
	// The wider chart range may lag the selected symbol's one-day feed.
	var selected table
	var official bool
	if !c.index && step == 1 && c.day == today() && c.until == "15:00" && (c.live || c.anchor == c.day) {
		selected = observedMinutes(c.day, c.code, false, table{})
		r := minuteRequest(c.day, c.code, false)
		if t, ok := settledTable(r.name, r.p, r.fields); ok {
			selected, official = t, true
		}
	}
	if directDay {
		end = c.anchor
		limit = "15:00"
	}
	p := params{"ts_code": c.code, "freq": c.period + "min", "start_date": iso(shift(c.day, -days)) + " 09:30:00", "end_date": iso(end) + " " + minuteEnd(feed, c.code, c.period, limit) + ":00"}
	raw, e := chartTable(feed, p, chartMinuteFields, end)
	if e != nil && len(selected.Items) == 0 && !strings.Contains(e.Error(), "暂无记录") {
		return out, e
	}
	raw, out.rawTimes = regularMinutes(feed, c.code, c.period, raw)
	rows := slices.Clone(raw.Items)
	if len(selected.Items) > 0 && (official || directDay || !slices.ContainsFunc(rows, func(r []any) bool { return strings.HasPrefix(str(r[1]), iso(c.day)) })) {
		rows = slices.DeleteFunc(rows, func(r []any) bool { return strings.HasPrefix(str(r[1]), iso(c.day)) })
		selected, out.rawTimes = regularMinutes(feed, c.code, c.period, selected)
		rows = append(rows, selected.Items...)
		if !official {
			out.source += " + rt_min_daily · 最后观察"
		}
	} else if directDay {
		api := "rt_min"
		if c.index {
			api = "rt_idx_min"
		}
		t, err := currentBars(api, c.code, c.day, c.until, c.period, c.live)
		if err != nil {
			p["start_date"] = iso(c.day) + " 09:30:00"
			p["end_date"] = iso(c.day) + " " + minuteEnd(feed, c.code, c.period, c.until) + ":00"
			t, err = ts(feed, p, chartMinuteFields, 30*time.Second)
			if err != nil {
				out.note += "当日分钟暂不可用。"
			} else {
				var times map[string]string
				t, times = regularMinutes(feed, c.code, c.period, t)
				if out.rawTimes == nil {
					out.rawTimes = times
				} else {
					for label, stamp := range times {
						out.rawTimes[label] = stamp
					}
				}
				out.note += "实时序列缺失，使用已发布分钟。"
			}
		} else {
			if c.live && step == 1 && !c.index {
				observedMinutes(c.day, c.code, false, t)
			}
			out.source += " + " + api + "_daily"
		}
		rows = append(rows, t.Items...)
	}
	slices.SortFunc(rows, func(a, b []any) int { return cmp.Compare(str(a[1]), str(b[1])) })
	last := ""
	prev := math.NaN()
	for _, r := range rows {
		d := str(r[1])
		if len(d) != 19 || d <= last || str(r[0]) != c.code || d > iso(c.day)+" "+c.until+":00" {
			return out, fmt.Errorf("分钟超窗、重复或标的不符")
		}
		last = d
		if !closedSlot(d, step) {
			continue
		}
		// A zero-volume endpoint is a source label, not a traded candle.
		if d[:10] == iso(c.day) && num(r[5]) > 0 {
			out.minuteTime, out.minuteClose = d, num(r[5])
		}
		b := studies.BarInput{Date: d, RawOpen: num(r[2]), RawHigh: num(r[3]), RawLow: num(r[4]), RawClose: num(r[5]), Volume: studies.Hands(positiveField(r[6])), Amount: positiveField(r[7]), PrevClose: prev, Turnover: math.NaN()}
		checkPrices(&b)
		if r[6] == 0.0 {
			b.Volume = 0
			b.Amount = math.NaN()
		}
		if c.index {
			b.Volume = math.NaN()
		}
		scaleBar(&b, 1)
		prev = b.Close
		if c.index {
			b.AvgPrice = math.NaN()
		}
		out.bars = append(out.bars, b)
	}
	if len(out.bars) == 0 {
		return out, fmt.Errorf("所选窗口无有效分钟成交")
	}
	if out.bars[len(out.bars)-1].Date[:10] != iso(c.day) {
		out.note += "观察日无有效分钟，显示上次有成交的交易日。"
	}
	out.note += "分钟为原价，零量保留原始时间位置，缺换手。"
	if c.index {
		out.note += "指数分钟量单位未经确认，量指标留空。"
	}
	return out, nil
}

func (c chartWindow) series() (chartSeries, error) {
	key := "chart-series:" + strings.Join([]string{c.code, c.day, c.next, c.anchor, c.at, c.until, c.period, c.adjust}, "|")
	if !c.minute() && !c.index {
		book, err := openHistory()
		if err != nil {
			return chartSeries{}, err
		}
		key += ":" + book.key()
	}
	age := 10 * time.Minute
	if c.live {
		age = 30 * time.Second
	}
	return memo(key, postTTL(c.day, age), func() (chartSeries, error) {
		var data chartSeries
		var e error
		if c.minute() {
			data, e = c.minutes()
		} else {
			data, e = c.daily()
		}
		if e != nil {
			return data, e
		}
		basis := "qfq"
		if data.adjust != "qfq" {
			basis = "display-only"
			data.note += "部分原式限前复权日线。"
		}
		if c.index {
			basis = "index"
		}
		gaps := 0
		for _, b := range data.bars {
			if !finite(b.Open) || !finite(b.High) || !finite(b.Low) || !finite(b.Close) {
				gaps++
			}
		}
		if gaps > 0 {
			data.note += fmt.Sprintf("%d 根价格不全，K 线留白。", gaps)
		}
		data.generation = builds.Add(1)
		data.input = studies.NewSeriesFromBars(c.code, data.bars)
		// When the close is missing, the ordinary close/rawClose conversion
		// is unavailable. The remaining fields still share the day's ratio.
		if data.adjust != "none" && c.period == "101" && gaps > 0 {
			for i, b := range data.bars {
				if !finite(b.Close) && b.PrevClose > 0 {
					switch {
					case b.RawOpen > 0:
						data.input.PrevClose[i] = b.PrevClose * (b.Open / b.RawOpen)
					case b.RawHigh > 0:
						data.input.PrevClose[i] = b.PrevClose * (b.High / b.RawHigh)
					case b.RawLow > 0:
						data.input.PrevClose[i] = b.PrevClose * (b.Low / b.RawLow)
					default:
						data.input.PrevClose[i] = math.NaN()
					}
				}
			}
		}
		data.rows = studies.ComputeChartSourceIndicators(c.code, data.bars, studies.SourceIndicatorOptions{Period: c.period, PriceBasis: basis})
		return data, nil
	})
}

func (c chartWindow) describeCandle(b obj, i int, r studies.BarInput, prev float64) {
	if c.index || c.period != "101" || !(prev > 0) {
		return
	}
	if i == 0 && firstSession(c.code, strings.ReplaceAll(r.Date, "-", "")) {
		markListing(b, prev)
		b["referenceSource"] = r.ReferenceSource
	} else if r.ReferenceSource == "stk_limit.pre_close" || r.ReferenceSource == "rt_k.pre_close" {
		b["referenceSource"] = r.ReferenceSource
	}
}

func (c chartWindow) candleFields(r studies.BarInput, prev float64) obj {
	b := obj{"open": lineNumber(r.Open), "high": lineNumber(r.High), "low": lineNumber(r.Low), "close": lineNumber(r.Close), "amp": nil, "pct": nil, "openPct": nil}
	if b["open"] == nil || b["high"] == nil || b["low"] == nil || b["close"] == nil {
		b["priceGap"] = true
	}
	if prev > 0 {
		if c.period == "101" {
			b["pct"] = lineNumber(pct(r.Close, prev))
		} else {
			b["pct"] = lineNumber(round(studies.Pct(r.Close, prev), 3))
		}
		b["openPct"] = lineNumber(round(studies.Pct(r.Open, prev), 3))
		b["amp"] = lineNumber(round(studies.Amplitude(r.High, r.Low, prev), 3))
	}
	return b
}

func chartQuery(dates []string, day, code string, p url.Values) (obj, error) {
	c, e := chartPoint(dates, day, code, p)
	if e != nil {
		return nil, e
	}
	count := 420
	if p.Has("count") {
		count, e = strconv.Atoi(p.Get("count"))
		if e != nil || count < 1 || count > 8000 {
			return nil, fmt.Errorf("展示根数范围 1–8000")
		}
	}
	config := studies.Parameters{"ma": nil, "vol": nil, "macd": nil, "kdj": nil, "boll": nil}
	if p.Has("studies") {
		config = nil
		if len(p.Get("studies")) > 12000 || json.Unmarshal([]byte(p.Get("studies")), &config) != nil || len(config) > 24 {
			return nil, fmt.Errorf("指标参数无效")
		}
	}
	data, e := c.series()
	if e != nil {
		return nil, e
	}
	start := max(0, len(data.bars)-count)
	s := data.input
	// A page changes the display slice, never the recursive calculation window.
	// Key by immutable input generation, not just symbol or latest price.
	key := fmt.Sprintf("chart-lines:%d:%s", data.generation, toJSON(config))

	computed, e := memo(key, 10*time.Minute, func() (studies.Lines, error) {
		return studies.Calculate(s, config)
	})
	if e != nil {
		return nil, e
	}
	lines := studies.Lines{}
	for id, group := range computed {
		lines[id] = map[string][]*float64{}
		for key, arr := range group {
			lines[id][key] = arr[start:]
		}
	}
	bars := make([]obj, 0, len(data.bars)-start)
	for i := start; i < len(data.bars); i++ {
		r := data.bars[i]
		prev := s.PrevClose[i]
		if c.period == "102" || c.period == "103" {
			prev = r.PrevClose
		}
		b := c.candleFields(r, prev)
		b["unfinished"], b["day"] = i == len(data.bars)-1 && c.unfinished(r.Date), r.Date[:10]
		b["volume"], b["amount"], b["turnover"] = lineNumber(r.Volume), lineNumber(r.Amount), lineNumber(r.Turnover)
		b["rawOpen"], b["rawHigh"], b["rawLow"], b["rawClose"] = lineNumber(r.RawOpen), lineNumber(r.RawHigh), lineNumber(r.RawLow), lineNumber(r.RawClose)
		b["preClose"], b["avgPrice"] = lineNumber(r.PrevClose), lineNumber(r.AvgPrice)
		if len(r.Date) > 10 {
			b["time"] = r.Date[11:16]
			if stamp := data.rawTimes[r.Date]; stamp != "" {
				b["tradeTime"] = stamp
			}
		}
		c.describeCandle(b, i, r, prev)
		bars = append(bars, b)
	}
	custom, e := chartCustom(s, p.Get("custom"), start)
	if e != nil {
		return nil, e
	}
	out := c.metadata(data)
	out["bars"], out["rows"], out["series"], out["custom"], out["prefix"] = bars, data.rows[start:], lines, custom, start
	return out, nil
}

func (c chartWindow) legacyBars(out *chartSeries, feed string) (map[string]float64, int, error) {
	end := c.anchor
	p := params{"ts_code": c.code, "start_date": firstHistoryDay(end), "end_date": end}
	var raw, adj, basic table
	var e, ae error
	parallel(func() { raw, e = chartTable(feed, p, dailyFields, end) }, func() {
		if !c.index && c.adjust != "none" {
			// adj_factor is published pre-open. Keep today's daily and daily_basic out.
			factorQuery := params{"ts_code": c.code, "start_date": p["start_date"], "end_date": c.day}
			adj, ae = chartTable("adj_factor", factorQuery, "ts_code,trade_date,adj_factor", c.day)
		}
	}, func() {
		if !c.index {
			basic, _ = chartTable("daily_basic", p, "ts_code,trade_date,turnover_rate", end)
		}
	})
	var closingRow []any
	if !c.index && c.day == end && end == today() {
		closingRow = dailyRecord(end, c.code)
	}
	if e != nil {
		if closingRow == nil || !strings.Contains(e.Error(), "暂无记录") {
			return nil, 0, e
		}
		out.note += "区间日线未到，使用已发布的当日收盘。"
	}
	fac, turn := map[string]float64{}, map[string]float64{}
	if ae == nil {
		for _, r := range adj.Items {
			if str(r[0]) == c.code && str(r[1]) <= c.day {
				d := str(r[1])
				if _, duplicate := fac[d]; duplicate {
					fac[d] = math.NaN()
				} else {
					fac[d] = positiveField(r[2])
				}
			}
		}
	}
	for _, r := range basic.Items {
		if str(r[0]) == c.code && str(r[1]) <= end {
			turn[str(r[1])] = missingNumber(r[2])
		}
	}
	rows := slices.Clone(raw.Items)
	if closingRow != nil {
		rows = slices.DeleteFunc(rows, func(row []any) bool { return row[1] == end })
		rows = append(rows, closingRow)
	}
	slices.SortFunc(rows, func(a, b []any) int { return cmp.Compare(str(a[1]), str(b[1])) })
	prev := ""
	missing := 0
	for _, r := range rows {
		d := str(r[1])
		if len(d) != 8 || d > end || d <= prev || str(r[0]) != c.code {
			return nil, 0, fmt.Errorf("日线标的、日期或顺序异常")
		}
		prev = d
		if r[8] == 0.0 && r[9] == 0.0 {
			continue
		}
		b := rawChartBar(r, c.index)
		if t, ok := turn[d]; ok {
			b.Turnover = t
		} else {
			missing++
		}
		out.bars = append(out.bars, b)
	}

	return fac, missing, nil
}
