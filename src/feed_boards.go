package main

import (
	"cmp"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"
)

type memberships map[string]map[string]bool

// Fetch a complete published cross-section once per session. Never turn a
// truncated board into a smaller denominator. Do not cache partial responses.
func memberSets(day string) (memberships, error) {
	return memo("dcSets"+day, 12*time.Hour, func() (memberships, error) {
		return cached("dcSets1"+day, 0, func() (memberships, error) {
			const fields = "trade_date,ts_code,con_code"
			all := memberships{}
			// offset is capped at 100000. Validate 4000 overlapping identities on the last page.
			var overlap []string
			last := ""
			for off := 0; off <= 100000; off = min(100000, off+8000) {
				datasetReads.add("dc_member")
				v, err := request("dc_member", params{"trade_date": day, "limit": "8000", "offset": strconv.Itoa(off)}, fields)
				if err != nil {
					return nil, err
				}
				if len(v.Items) > 8000 || len(v.Items) > 0 && strings.Join(v.Fields, ",") != fields {
					return nil, fmt.Errorf("板块成分分页契约变化")
				}
				if off == 100000 && len(v.Items) < len(overlap) {
					return nil, fmt.Errorf("板块成分尾页缺失")
				}
				for i, r := range v.Items {
					if len(r) != 3 || str(r[0]) != day {
						return nil, fmt.Errorf("板块成分日期异常")
					}
					b, c := str(r[1]), str(r[2])
					if off == 100000 && i < len(overlap) {
						if b+c != overlap[i] {
							return nil, fmt.Errorf("板块成分页交界不一致")
						}
						continue
					}
					if off == 96000 && i >= 4000 {
						overlap = append(overlap, b+c)
					}
					if b < last {
						return nil, fmt.Errorf("板块成分顺序变化")
					}
					last = b
					if !strings.HasSuffix(b, ".DC") || c == "" || all[b][c] {
						return nil, fmt.Errorf("板块分页重复或代码异常 %s %s offset=%d", b, c, off)
					}
					if all[b] == nil {
						all[b] = map[string]bool{}
					}
					all[b][c] = true
				}
				if len(v.Items) < 8000 {
					if v.Has_more || len(all) == 0 {
						return nil, fmt.Errorf("板块成分不完整")
					}
					return all, nil
				}
				if off == 100000 {
					delete(all, last)
					return all, nil
				}
			}
			return nil, fmt.Errorf("板块成分页数超限")
		})
	})
}

// Current and reference ranks use the same dated constituents. A gap in
// coverage never creates fictitious turnover or a rank comparison.
func (f *frame) comparable(a, b tick) bool {
	if a.sec < 0 || b.sec < 0 {
		return false
	}
	delta := a.sec - b.sec
	if f.replay {
		return delta == 900
	}
	return delta >= 300 && delta <= 360 && a.sec <= 15*3600
}
func (f *frame) changes(c string, r obj) {
	if f.sample == nil {
		return
	}
	a, ok := f.sample.rows[c]
	if !ok {
		return
	}
	if !a.noPct {
		r["relative"] = round(a.pct-f.sample.median, 3)
	}
	if f.base == nil {
		return
	}
	b, ok := f.base.rows[c]
	if !ok || !f.comparable(a, b) {
		return
	}
	if !a.noPct && !b.noPct {
		r["deltaPct"] = round(a.pct-b.pct, 3)
		r["deltaRelative"] = round((a.pct-b.pct)-(f.sample.median-f.base.median), 3)
	}
	r["deltaSeconds"] = a.sec - b.sec
	if a.amount >= b.amount && b.amount > 0 {
		r["deltaAmount"] = round(a.amount-b.amount, 2)
	}
	if a.limitKnown && b.limitKnown && a.up != b.up {
		r["previousAtLimit"], r["nowAtLimit"] = b.up, a.up
	}
}
func groupSample(s *sample, set map[string]bool) obj {
	var change []float64
	var amt, big float64
	var up, down, zt, known, traded, amounts int
	for c := range set {
		x, ok := s.rows[c]
		if !ok {
			continue
		}
		traded++
		if x.amount > 0 {
			amt += x.amount
			amounts++
		}
		big = max(big, x.amount)
		if x.noPct {
			continue
		}
		change = append(change, x.pct)
		if x.pct > 0 {
			up++
		} else if x.pct < 0 {
			down++
		}
		if x.limitKnown {
			known++
			if x.up {
				zt++
			}
		}
	}
	n := len(change)
	r := obj{"count": n, "expected": len(set), "bandCount": known, "upCount": up, "downCount": down}
	if traded > 0 {
		r["traded"], r["amountCount"] = traded, amounts
		if amounts > 0 {
			r["amount"] = round(amt, 2)
		}
		if amt > 0 && amounts == traded {
			r["top1Share"] = round(big*100/amt, 2)
		}
	}
	if n == 0 {
		return r
	}
	slices.Sort(change)
	pct := (change[(n-1)/2] + change[n/2]) / 2
	r["changePct"], r["share"] = round(pct, 4), round(100*float64(up)/float64(n), 2)
	r["relative"] = round(pct-s.median, 3)
	if known > 0 {
		r["ztCount"] = zt
	}
	return r
}
func rankRows(rows []obj) {
	slices.SortFunc(rows, func(a, b obj) int {
		x, y := a["quote"].(obj), b["quote"].(obj)
		if x["changePct"] == nil && y["changePct"] != nil {
			return 1
		}
		if x["changePct"] != nil && y["changePct"] == nil {
			return -1
		}
		return cmp.Or(cmp.Compare(num(y["changePct"]), num(x["changePct"])), cmp.Compare(str(a["code"]), str(b["code"])))
	})
	for i, r := range rows {
		if q := r["quote"].(obj); q["changePct"] != nil {
			q["rank"] = i + 1
		}
	}
}
func aggregateBoards(f *frame, anchor, group string) ([]obj, error) {
	list, e := boardList(anchor, group)
	if e != nil {
		return nil, e
	}
	sets, e := memberSets(anchor)
	if e != nil {
		return nil, e
	}
	var rows, before []obj
	missing := 0
	for _, item := range list["rows"].([]obj) {
		code := str(item["code"])
		set := sets[code]
		if len(set) == 0 {
			missing++
			if missing > 20 {
				return nil, fmt.Errorf("缺失过多已知板块成分，停止排行")
			}
			set, e = boardMembers(anchor, code)
			if e != nil {
				return nil, e
			}
		}
		q := groupSample(f.sample, set)
		row := obj{"code": strings.TrimSuffix(code, ".DC"), "name": item["name"], "quote": q}
		rows = append(rows, row)
		if f.base == nil {
			continue
		}
		old := groupSample(f.base, set)
		before = append(before, obj{"code": row["code"], "quote": old, "current": q})
		priceOK, amountOK := f.sameWindow(set)
		if priceOK && q["changePct"] != nil && old["changePct"] != nil {
			q["deltaPct"] = round(num(q["changePct"])-num(old["changePct"]), 3)
			q["deltaRelative"] = round(num(q["relative"])-num(old["relative"]), 3)
		}
		if amountOK && q["amount"] != nil && old["amount"] != nil {
			q["deltaAmount"] = round(num(q["amount"])-num(old["amount"]), 2)
		}
	}
	rankRows(rows)
	// A rank delta also depends on the peers used in both rankings.
	for _, row := range before {
		q, old := row["current"].(obj), row["quote"].(obj)
		if q["deltaPct"] == nil && (q["changePct"] != nil || old["changePct"] != nil) {
			return rows, nil
		}
	}
	rankRows(before)
	for _, row := range before {
		q, old := row["current"].(obj), row["quote"].(obj)
		if q["deltaPct"] != nil {
			q["rankChange"] = old["rank"].(int) - q["rank"].(int)
		}
	}
	return rows, nil
}

func (f *frame) sameWindow(set map[string]bool) (bool, bool) {
	prices, amounts := true, true
	for code := range set {
		current, nowOK := f.sample.rows[code]
		base, baseOK := f.base.rows[code]
		if nowOK != baseOK || nowOK && !f.comparable(current, base) {
			return false, false
		}
		if !nowOK {
			continue
		}
		prices = prices && current.noPct == base.noPct
		amounts = amounts && base.amount > 0 && current.amount >= base.amount
	}
	return prices, amounts
}
