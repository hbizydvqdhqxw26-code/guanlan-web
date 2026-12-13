package main

import (
	"time"
)

func basicData(day string) (table, error) {
	return memo("dailyBasic:"+day, postTTL(day, 25*time.Minute), func() (table, error) {
		t, e := ts("daily_basic", params{"trade_date": day}, basicFields, ttl(day))
		if e != nil {
			return table{}, e
		}
		return uniqueDayRows(t, day, 8), nil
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
func closing(day string) (obj, bool) {
	_, c, e := observedDaily(day)
	if e == nil {
		e = c.err()
	}
	v := obj{"date": day, "daily": c}
	if e != nil {
		v["error"] = e.Error()
	}
	return v, e == nil
}
