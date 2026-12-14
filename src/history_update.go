package main

import (
	"crypto/sha256"
	"fmt"
	"math"
	"os"
	"slices"
	"strings"
	"time"
)

// Only an explicit maintenance command backfills the market. A saturated
// response is split before publication, even when has_more is missing.
type historyBatch struct {
	sources []historySource
	next    time.Time
	query   func(string, params, string) (table, error)
}

func (h *historyBatch) fetch(api, code string, days []string) error {
	return h.fetchFields(api, code, days, historyFields[api])
}
func (h *historyBatch) fetchFields(api, code string, days []string, fields string) error {
	if len(days) == 0 {
		return nil
	}
	p := params{"start_date": days[0], "end_date": days[len(days)-1]}
	if code != "" {
		p["ts_code"] = code
	} else if api != "suspend_d" || len(days) == 1 {
		p = params{"trade_date": days[0]}
	}
	s := historySource{API: api, Params: p, Fields: fields, Origin: "history-data"}
	if _, err := os.Stat(s.path()); os.IsNotExist(err) && h.query == nil {
		// Keep headroom below the 500 requests/minute limit. Never retry a
		// rate-limit error as if it were pagination.
		if t := time.Until(h.next); t > 0 {
			time.Sleep(t)
		}
		h.next = time.Now().Add(140 * time.Millisecond)
	}
	var t table
	var e error
	if h.query != nil {
		t, e = h.query(api, p, s.Fields)
	} else {
		t, e = ts(api, p, s.Fields, 0)
	}
	if t.Has_more || len(t.Items) >= rowLimit(api) {
		if len(days) < 2 {
			return fmt.Errorf("%s %s 单日截断", api, days[0])
		}
		mid := len(days) / 2
		if e = h.fetchFields(api, code, days[:mid], fields); e != nil {
			return e
		}
		return h.fetchFields(api, code, days[mid:], fields)
	}
	if e != nil {
		return e
	}
	if h.query != nil {
		return nil
	}
	raw, e := os.ReadFile(s.path())
	if e != nil {
		return e
	}
	s.SHA256 = fmt.Sprintf("%x", sha256.Sum256(raw))
	h.sources = append(h.sources, s)
	return nil
}

func historicalDays(b *historyBook, from, end string) ([]string, error) {
	var days []string
	if b != nil && dateID(from) >= b.index.Calendar[0] && dateID(end) <= b.last() {
		for _, id := range b.index.Calendar {
			if id >= dateID(from) && id <= dateID(end) {
				days = append(days, b.date(id))
			}
		}
	} else if from >= "20220101" && end <= today() {
		t, e := tradingDays()
		if e != nil {
			return nil, e
		}
		for _, r := range t.Items {
			if d := str(r[0]); d >= from && d <= end {
				days = append(days, d)
			}
		}
		slices.Sort(days)
	} else {
		for start := from; start <= end; {
			last := min(shift(start, 5000), end)
			t, e := ts("trade_cal", params{"exchange": "SSE", "is_open": "1", "start_date": start, "end_date": last}, "cal_date", 0)
			if e != nil {
				return nil, e
			}
			for _, r := range t.Items {
				if d := str(r[0]); d >= start && d <= last {
					days = append(days, d)
				}
			}
			start = shift(last, 1)
		}
		slices.Sort(days)
	}
	if len(days) == 0 {
		return nil, fmt.Errorf("区间无交易日")
	}
	return slices.Compact(days), nil
}

func (b *historyBook) missing(code, api string, days []string) ([]bool, error) {
	byDate := map[uint32]dailyPoint{}
	if b != nil && code != "" {
		pts, e := b.points(identifier(b.index.Aliases, code), dateID(days[0]), dateID(days[len(days)-1]))
		if e != nil {
			return nil, e
		}
		for _, p := range pts {
			byDate[p.Day] = p
		}
	}
	gaps := make([]bool, len(days))
	for i, d := range days {
		day := dateID(d)
		if code == "" || api == "suspend_d" {
			gaps[i] = b == nil || b.index.Market[day]&historyMask(api) == 0
			continue
		}
		v, ok := byDate[day]
		if v.suspended() {
			continue
		}
		switch api {
		case "daily":
			gaps[i] = !ok || v.Flags&hasTrade == 0 || !(v.V[histClose] > 0)
		case "adj_factor":
			gaps[i] = !ok || !(v.V[histFactor] > 0)
		case "daily_basic":
			gaps[i] = !ok || math.IsNaN(v.V[histTurn])
		}
	}
	return gaps, nil
}

func (h *historyBatch) complete(b *historyBook, days, codes, fields []string) error {
	for _, api := range fields {
		targets := codes
		if len(codes) == 0 || len(codes) > 12 {
			targets = []string{""}
		}
		for _, code := range targets {
			gaps, e := b.missing(code, api, days)
			if e != nil {
				return e
			}
			for i := 0; i < len(days); {
				if !gaps[i] {
					i++
					continue
				}
				j := i + 1
				if code != "" || api == "suspend_d" {
					for j < len(days) && gaps[j] && j-i < 5000 {
						j++
					}
				}
				if e = h.fetch(api, code, days[i:j]); e != nil {
					return e
				}
				i = j
			}
		}
	}
	return nil
}

func updateHistory(b *historyBook, p params, one bool) (obj, error) {
	from, end := p["from"], p["date"]
	if one {
		from = end
	}
	for _, d := range []string{from, end} {
		if _, err := time.Parse("20060102", d); err != nil {
			return nil, err
		}
	}
	if end < from || end >= today() {
		return nil, fmt.Errorf("只整理已结束的历史交易日，请检查区间")
	}
	if p["config"] != "" || os.Getenv("GUANLAN_TUSHARE_TOKEN") != "" {
		if e := configure(p["config"]); e != nil {
			return nil, e
		}
	}
	var codes []string
	if v, ok := p["codes"]; ok {
		for _, c := range strings.Split(v, ",") {
			code := full(c)
			if !aShare(code) {
				return nil, fmt.Errorf("无效证券代码 %q", c)
			}
			codes = append(codes, code)
		}
		slices.Sort(codes)
		codes = slices.Compact(codes)
	}
	fields := []string{"daily", "adj_factor", "suspend_d"}
	if p["fields"] != "" {
		fields = strings.Split(p["fields"], ",")
		for _, api := range fields {
			if historyMask(api) == 0 && (api != "daily_basic" || len(codes) == 0 || len(codes) > 12) {
				return nil, fmt.Errorf("不支持的历史字段或范围 %s", api)
			}
		}
	}
	days, e := historicalDays(b, from, end)
	if e != nil {
		return nil, e
	}
	batch := &historyBatch{}
	problem := batch.complete(b, days, codes, fields)
	result, e := prepareHistory(batch.sources)
	if e != nil {
		return nil, e
	}
	result["daysRequested"] = len(days)
	if problem != nil {
		result["incomplete"] = problem.Error()
	}
	return result, nil
}
