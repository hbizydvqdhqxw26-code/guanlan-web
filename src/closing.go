package main

import (
	"fmt"
	"time"
)

func basicData(day string) (table, error) {
	return memo("dailyBasic:"+day, postTTL(day, 25*time.Minute), func() (table, error) {
		t, e := ts("daily_basic", params{"trade_date": day}, basicFields, ttl(day))
		if e != nil {
			return table{}, e
		}
		seen := map[string]bool{}
		for _, r := range t.Items {
			c := str(r[0])
			if r[1] != day || !aShare(c) || seen[c] {
				return table{}, fmt.Errorf("每日指标身份或日期不符 %s", c)
			}
			seen[c] = true
		}
		return t, nil
	})
}
func dataset(count, want int, e error) obj {
	v := obj{"state": "partial", "valid": count, "expected": want}
	if e != nil {
		v["state"] = "unknown"
		v["error"] = e.Error()
	} else if count == want {
		v["state"] = "complete"
	}
	return v
}
func basicCoverage(day string, expected map[string]int, b table, e error) obj {
	n := 0
	for _, r := range b.Items {
		if _, ok := expected[str(r[0])]; ok && r[1] == day && numberPresent(r[2]) && num(r[2]) >= 0 && num(r[6]) > 0 && num(r[7]) > 0 {
			n++
		}
	}
	return dataset(n, len(expected), e)
}
func poolReadiness(day string, p poolSet, daily table, verified bool) obj {
	out := obj{}
	for _, k := range []string{"zt", "dt", "zb", "yzt"} {
		state := "reported"
		if p.Rows[k] == nil {
			state = "unknown"
		} else if len(p.Rows[k]) == 0 {
			state = "empty"
		}
		out[k] = obj{"state": state, "rows": len(p.Rows[k])}
	}
	if !verified {
		return out
	}
	st, e := stockST(day)
	if e != nil {
		out["error"] = e.Error()
		return out
	}
	b, e := priceBands(day)
	if e != nil {
		out["error"] = e.Error()
		return out
	}
	levels := map[string][]any{}
	for _, r := range b.Items {
		levels[str(r[0])] = r
	}
	want := map[string]map[string]bool{"zt": {}, "dt": {}, "yzt": {}}
	traded := map[string]bool{}
	comparable := true
	for _, r := range daily.Items {
		c := str(r[0])
		if num(r[8]) <= 0 {
			continue
		}
		traded[c] = true
		if st[c] {
			continue
		}
		x := levels[c]
		if x == nil {
			comparable = false
			continue
		}
		if num(x[3]) > num(r[6]) && num(x[4]) > 0 && num(x[4]) < num(r[6]) {
			if r[5] == x[3] {
				want["zt"][c] = true
			}
			if r[5] == x[4] {
				want["dt"][c] = true
			}
		}
	}
	for _, r := range p.Prior {
		if c := full(r.C); traded[c] {
			want["yzt"][c] = true
		}
	}
	for k, set := range want {
		if p.Rows[k] == nil || (!comparable && k != "yzt") {
			continue
		}
		n := 0
		for _, r := range p.Rows[k] {
			if set[full(r.C)] {
				n++
			}
		}
		v := dataset(n, len(set), nil)
		v["rows"] = len(p.Rows[k])
		if len(p.Rows[k]) != n {
			v["state"] = "partial"
		}
		out[k] = v
	}
	// A daily high touching the band is not evidence of membership in the
	// official failed-limit pool. Never certify that sparse list from OHLC.
	for _, row := range p.Rows["zb"] {
		if !traded[full(row.C)] {
			out["zb"].(obj)["state"] = "partial"
		}
	}
	return out
}

// Coverage of optional datasets is independent. No aggregate "everything final" bit.
func closeDetails(day string, daily table, cv coverage, err error) obj {
	var basic table
	var funds map[string]obj
	var be, fe error
	var p poolSet
	parallel(func() { basic, be = basicData(day) }, func() { funds, fe = stockFunds(day) }, func() { p = pools(day) })
	v := obj{"date": day, "daily": cv, "pools": poolReadiness(day, p, daily, err == nil)}
	expected := map[string]int{}
	if err == nil {
		for _, r := range daily.Items {
			if num(r[8]) > 0 {
				expected[str(r[0])] = 1
			}
		}
	} else {
		v["error"] = err.Error()
		if u, e := identities(day); e == nil {
			for c := range u.listed {
				if !u.suspended[c] {
					expected[c] = 1
				}
			}
		} else {
			v["dailyBasic"], v["moneyflow"] = dataset(0, 0, e), dataset(0, 0, e)
			return v
		}
	}
	n := 0
	for c := range expected {
		if funds[c] != nil {
			n++
		}
	}
	v["dailyBasic"], v["moneyflow"] = basicCoverage(day, expected, basic, be), dataset(n, len(expected), fe)
	return v
}
func closing(day string) (obj, bool) {
	t, c, e := checkedDaily(day)
	return closeDetails(day, t, c, e), e == nil
}
