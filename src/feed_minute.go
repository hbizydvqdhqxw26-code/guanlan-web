package main

import (
	"fmt"
	"slices"
	"strings"
	"time"
)

// The Shenwan index is requested only by its board view. Market breadth
// already comes from the shared stock snapshot, without any rt_min batches.
func swNow(day string) ([]obj, error) {
	const fields = "ts_code,name,trade_time,close,pre_close,amount"
	v, e := direct("rt_sw_k", params{}, fields)
	if e != nil {
		return nil, e
	}
	if v.Has_more || strings.Join(v.Fields, ",") != fields {
		return nil, fmt.Errorf("申万行情截断或字段异常")
	}
	out := []obj{}
	for _, r := range v.Items {
		if len(r) != 6 || len(str(r[2])) != 19 || str(r[2])[:10] != iso(day) || num(r[3]) <= 0 {
			continue
		}
		out = append(out, obj{"code": r[0], "name": r[1], "time": str(r[2])[11:], "quote": obj{"indexChangePct": lineNumber(pct(num(r[3]), num(r[4]))), "amount": r[5]}})
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("无当日申万指数")
	}
	slices.SortFunc(out, func(a, b obj) int { return strings.Compare(str(a["code"]), str(b["code"])) })
	return out, nil
}
func swAt(day, at string) ([]obj, error) {
	if len(at) < 5 || day != today() {
		return nil, fmt.Errorf("申万实时行情仅支持当前交易日")
	}
	rows, e := memo("sw"+day+at[:5], time.Minute, func() ([]obj, error) { return swNow(day) })
	if e != nil {
		return nil, e
	}
	var out []obj
	instant := now()
	for _, r := range rows {
		// A midday publication (e.g. 11:32) describes the morning market.
		// Keep the supplier time visible, never apply it to an earlier frame.
		stamp, ok := rowStamp(day, iso(day)+" "+str(r["time"]), sessionPhase(instant, day, true), instant)
		if ok && stamp[11:] <= at {
			out = append(out, r)
		}
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("尚无该时点的申万实时行情")
	}
	slices.SortStableFunc(out, func(a, b obj) int {
		return compareBoardPct(a["quote"].(obj)["indexChangePct"], b["quote"].(obj)["indexChangePct"])
	})
	return out, nil
}
