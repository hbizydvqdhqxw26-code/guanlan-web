package main

import (
	"cmp"
	"fmt"
	"maps"
	"math"
	"slices"
	"strings"
	"sync"
	"time"
)

// Only fetch a missing column on dates covered by the existing book. Never
// replace conflicting evidence or treat a confirmed suspension as a hole.
type historyGap struct{ code, api, fields string }
type historyGaps map[historyGap][]uint32

var dailyColumns = [histAmount + 1]string{"open", "high", "low", "close", "pre_close", "vol", "amount"}

const priceColumns = 1<<histOpen | 1<<histHigh | 1<<histLow | 1<<histClose

func (g historyGaps) check(code string, p dailyPoint, mask uint32) {
	if p.suspended() {
		return
	}
	var fields []string
	for i, v := range p.V {
		if mask&(1<<i) == 0 || p.Flags&(1<<i) != 0 || !math.IsNaN(v) {
			continue
		}
		if p.Day >= dateID(today()) {
			return
		}
		api := ""
		switch i {
		case histTurn:
			api = "daily_basic"
		case histFactor:
			api = "adj_factor"
		default:
			fields = append(fields, dailyColumns[i])
			continue
		}
		key := historyGap{code, api, historyFields[api]}
		g[key] = append(g[key], p.Day)
	}
	if len(fields) > 0 {
		key := historyGap{code, "daily", "ts_code,trade_date," + strings.Join(fields, ",")}
		g[key] = append(g[key], p.Day)
	}
}

var historyFill sync.Mutex

// Reuse history-data validation, segment publishing and the existing raw
// cache. A failed auxiliary fetch must not discard another accepted field.
func (g historyGaps) fill(b *historyBook) (*historyBook, error) {
	if len(g) == 0 {
		return b, nil
	}
	historyFill.Lock()
	defer historyFill.Unlock()
	// Use a market request only if many securities need the same
	// session and columns. Unrelated sparse holes stay symbol-scoped.
	if len(g) > 12 {
		counts := map[historyGap]map[uint32]int{}
		for k, days := range g {
			k.code = ""
			if counts[k] == nil {
				counts[k] = map[uint32]int{}
			}
			for _, d := range days {
				counts[k][d]++
			}
		}
		batched := historyGaps{}
		for k, days := range g {
			market := k
			market.code = ""
			for _, d := range days {
				key := k
				if counts[market][d] > 12 {
					key = market
				}
				batched[key] = append(batched[key], d)
			}
		}
		g = batched
	}
	h := historyBatch{}
	var warning error
	// Keep an interactive query bounded even on a sparse import. Large
	// backfills belong to history-data, not one blocked desk request.
	budget := 12
gaps:
	for _, gap := range slices.SortedFunc(maps.Keys(g), func(a, b historyGap) int {
		return cmp.Or(cmp.Compare(a.code, b.code), cmp.Compare(a.api, b.api), cmp.Compare(a.fields, b.fields))
	}) {
		days := g[gap]
		slices.Sort(days)
		days = slices.Compact(days)
		for len(days) > 0 {
			if budget == 0 {
				warning = fmt.Errorf("历史缺列较多，本次分批补取，其余待补")
				break gaps
			}
			budget--
			start, _ := slices.BinarySearch(b.index.Calendar, days[0])
			n := 1
			for gap.code != "" && n < len(days) && start+n < len(b.index.Calendar) && days[n] == b.index.Calendar[start+n] {
				n++
			}
			window := make([]string, n)
			for j, d := range days[:n] {
				window[j] = dateKey(d)
			}
			days = days[n:]
			key := "hist-fill:" + dir + "|" + gap.code + gap.api + gap.fields + window[0] + window[n-1]
			sources, err := memo(key, time.Minute, func() ([]historySource, error) {
				first := len(h.sources)
				err := h.fetchFields(gap.api, gap.code, window, gap.fields)
				out := slices.Clone(h.sources[first:])
				h.sources = h.sources[:first]
				return out, err
			})
			if err != nil {
				warning = err
				continue
			}
			h.sources = append(h.sources, sources...)
		}
	}
	if len(h.sources) == 0 {
		return b, warning
	}
	result, err := prepareHistory(h.sources)
	if err != nil {
		return b, err
	}
	if rejected := result["rejected"].([]string); len(rejected) > 0 {
		warning = fmt.Errorf("历史补列拒收 %d 份", len(rejected))
	}
	fresh, err := openHistory()
	if err != nil || fresh == nil {
		return b, err
	}
	return fresh, warning
}

func (p *scanPlan) column(id string) {
	switch id {
	case "open", "o":
		p.columns |= 1 << histOpen
	case "high", "h":
		p.columns |= 1 << histHigh
	case "low", "l":
		p.columns |= 1 << histLow
	case "volume", "v", "vol_ratio_5d", "vol_ratio_20d", "pvol_vol_ratio1", "pvol_vol_ratio10", "pvol_heap_wma5", "pvol_heap_wma5_up", "pvol_heap_ma5", "pvol_is_heap", "pvol_liang_wang":
		p.columns |= 1 << histVolume
	case "amount", "pvol_amo_new_high":
		p.columns |= 1 << histAmount
	case "prev_close", "pct", "consec_up":
		p.columns |= 1<<histPrev | 1<<histClose
	case "vwap":
		p.columns |= 1<<histVolume | 1<<histAmount
	case "drawdown_20d", "drawdown_60d":
		p.columns |= 1<<histHigh | 1<<histClose
	case "atr14_pct":
		p.columns |= 1<<histHigh | 1<<histLow | 1<<histClose | 1<<histPrev
	case "donchian_up()":
		p.columns |= 1 << histHigh
	case "donchian_dn()":
		p.columns |= 1 << histLow
	case "donchian_mid()", "sar()":
		p.columns |= 1<<histHigh | 1<<histLow
	case "obv()", "vr()":
		p.columns |= 1<<histClose | 1<<histVolume
	case "vwap()":
		p.columns |= 1<<histHigh | 1<<histLow | 1<<histClose | 1<<histVolume
	case "atr()", "supertrend()", "supertrend_dir()", "dmi_pdi()", "dmi_mdi()", "dmi_adx()":
		p.columns |= priceColumns
	case "wr()", "cci()", "kdj_k", "kdj_d", "kdj_j", "pos_60d":
		p.columns |= 1<<histHigh | 1<<histLow | 1<<histClose
	case "amplitude":
		p.columns |= 1<<histHigh | 1<<histLow | 1<<histPrev
	default:
		p.columns |= 1 << histClose
	}
}

// Do not read final bars into a developing observation.
func (p scanPlan) complete(b *historyBook, w chartWindow, rows []*securityRow) (*historyBook, error) {

	g := historyGaps{}
	mask := p.columns
	if p.prices {
		mask |= 1 << histFactor
	}
	for _, r := range rows {
		if r.Close <= 0 {
			continue
		}
		code := identifier(b.index.Aliases, r.Code)
		n := max(1, p.bars-1)
		if p.full {
			n = 0
		}
		pts, e := b.prefix(code, b.start(code, dateID(r.listed)), dateID(w.previous), n)
		if e != nil {
			return b, e
		}
		for _, pt := range pts {
			g.check(code, pt, mask)
		}
		if p.prices && dateID(w.day) <= b.last() {
			pts, e = b.points(code, dateID(w.day), dateID(w.day))
			if e != nil {
				return b, e
			}
			head := emptyPoint(dateID(w.day))
			if len(pts) > 0 {
				head = pts[0]
			}
			g.check(code, head, 1<<histFactor)
		}
	}
	return g.fill(b)
}
