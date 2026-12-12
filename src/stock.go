package main

import (
	"cmp"

	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"
)

func stock(day, code, period, adj string) (obj, error) {
	if period == "" {
		period = "D"
	}
	if adj == "" {
		adj = "raw"
	}
	if !slices.Contains([]string{"D", "W", "M"}, period) || !slices.Contains([]string{"raw", "qfq", "hfq"}, adj) {
		return nil, fmt.Errorf("无效周期或复权方式")
	}
	series := "daily"
	if benchmarkCode(code) {
		if adj != "raw" {
			return nil, fmt.Errorf("指数不支持复权")
		}
		series = "index_daily"
	}
	return memo("k"+code+day+period+adj, 20*time.Minute, func() (obj, error) {
		params := params{"ts_code": code, "start_date": shift(day, -1250), "end_date": day}
		daily, e := memo("symbol"+day+code, 15*time.Minute, func() (table, error) { return ts(series, params, dailyFields, ttl(day)) })
		if e != nil {
			return nil, e
		}
		if len(daily.Items) == 0 {
			return nil, fmt.Errorf("该标的没有可用日线")
		}
		data := slices.Clone(daily.Items)
		slices.SortFunc(data, func(a, b []any) int { return cmp.Compare(str(a[1]), str(b[1])) })
		fac := map[string]float64{}
		base := 1.
		if adj == "qfq" || adj == "hfq" {
			v, e := memo("factor"+code+day, time.Hour, func() (table, error) { return ts("adj_factor", params, "ts_code,trade_date,adj_factor", ttl(day)) })
			if e != nil {
				return nil, e
			}
			for _, r := range v.Items {
				if str(r[0]) == code {
					fac[str(r[1])] = num(r[2])
				}
			}
			if adj == "qfq" {
				base = fac[str(data[len(data)-1][1])]
			}
		}
		bars := []obj{}
		var prevKey, prevDay string
		for _, r := range data {
			d := str(r[1])
			if d > day || d <= prevDay || str(r[0]) != code || len(d) != 8 || num(r[5]) <= 0 {
				return nil, fmt.Errorf("个股日线身份、日期或价格异常")
			}
			prevDay = d
			factor := 1.
			if adj == "qfq" || adj == "hfq" {
				if base <= 0 || fac[d] <= 0 {
					return nil, fmt.Errorf("复权因子缺失 %s", d)
				}
				factor = fac[d] / base
			}
			key := d
			if period == "W" {
				t, _ := time.Parse("20060102", d)
				y, w := t.ISOWeek()
				key = fmt.Sprintf("%04d-%02d", y, w)
			}
			if period == "M" {
				key = d[:6]
			}
			if prevKey != key {
				bars = append(bars, obj{"open": num(r[2]) * factor, "high": num(r[3]) * factor, "low": num(r[4]) * factor, "prev": num(r[6]) * factor})
				prevKey = key
			}
			b := bars[len(bars)-1]
			b["date"] = d
			b["close"] = num(r[5]) * factor
			b["high"] = max(num(b["high"]), num(r[3])*factor)
			b["low"] = min(num(b["low"]), num(r[4])*factor)
			b["vol"] = num(b["vol"]) + num(r[8])
			b["amount"] = num(b["amount"]) + num(r[9])*1000
			if period == "D" {
				b["pct"] = r[7]
			} else if len(bars) > 1 {
				b["pct"] = round(100*(num(b["close"])/num(bars[len(bars)-2]["close"])-1), 2)
			}
		}
		builds.Add(1)
		addStudies(bars)
		if series == "index_daily" {
			return obj{"date": day, "asof": prevDay, "code": code, "bars": bars, "period": period, "adj": adj, "source": "Tushare index_daily"}, nil
		}
		info, e := dayFor(day)
		if e != nil {
			return nil, e
		}
		x := obj{"date": day, "asof": prevDay, "code": code, "bars": bars, "period": period, "adj": adj, "source": "Tushare daily"}
		if i, ok := info.ByCode[code]; ok {
			x["quote"] = info.Rows[i].view()
		} else {
			x["note"] = "选定日无成交，图表止于 " + prevDay
		}
		return x, nil
	})
}

func intraday(day, code, until string, live bool) (obj, error) {
	age := 15 * time.Minute
	if live {
		age = 30 * time.Second
	}
	return memo(fmt.Sprint("minutes", day, code, until, live), age, func() (obj, error) {
		var r table
		var e error
		source := "Tushare stk_mins"
		if live {
			r, e = realtimeMinutes("rt_min", code, day, until)
			if e == nil {
				source = "Tushare rt_min_daily"
			}
		}
		if len(r.Items) == 0 {
			r, e = ts("stk_mins", params{"ts_code": code, "freq": "1min", "start_date": iso(day) + " 09:00:00", "end_date": iso(day) + " " + until + ":00"}, "ts_code,trade_time,open,high,low,close,vol,amount", ttl(day))
		}
		if e != nil {
			return nil, e
		}
		slices.SortFunc(r.Items, func(a, b []any) int { return cmp.Compare(str(a[1]), str(b[1])) })
		var rows []obj
		builds.Add(1)
		var volume, amount float64
		last := ""
		for _, bar := range r.Items {
			stamp := str(bar[1])
			if len(stamp) != 19 || stamp > iso(day)+" "+until+":00" || stamp <= last || !strings.HasPrefix(stamp, iso(day)) || str(bar[0]) != code {
				return nil, fmt.Errorf("分钟身份或日期不符")
			}
			last = stamp
			amount += num(bar[7])
			volume += num(bar[6])
			x := obj{"time": stamp[11:16], "close": bar[5], "vol": num(bar[6]) / 100}
			if volume > 0 {
				x["avg"] = round(amount/volume, 3)
			}
			rows = append(rows, x)
		}
		return obj{"date": day, "code": code, "rows": rows, "source": source, "cutoff": until}, nil
	})
}
func book(code string) (obj, error) {
	return memo("book"+code, 12*time.Second, func() (obj, error) {
		m, e := quotes(code)
		if e != nil {
			return nil, e
		}
		v, ok := m[code]
		if !ok {
			return nil, fmt.Errorf("盘口未覆盖 %s", code)
		}
		return v, nil
	})
}
func track(day, anchor, pool, industry string) (obj, error) {
	builds.Add(1)
	if anchor >= day {
		return nil, fmt.Errorf("起始日须早于观察日")
	}
	a, e := dayFor(anchor)
	if e != nil {
		return nil, e
	}
	d, e := dayFor(day)
	if e != nil {
		return nil, e
	}
	if pool != "" && a.Pools.Rows[pool] == nil {
		return nil, fmt.Errorf("起始日缺少该池")
	}
	out := []obj{}
	var current []quote
	var absent []string
	for _, q := range a.Rows {
		if industry != "" && q.Industry != industry || pool == "yzt" && !q.Yesterday || pool != "" && pool != "yzt" && pool != q.Pool {
			continue
		}
		if j, ok := d.ByCode[q.Code]; ok {
			r := d.Rows[j]
			v := r.view()
			v["anchorClose"] = q.Close
			v["anchorLevel"] = q.Level
			v["rawChange"] = round((r.Close/q.Close-1)*100, 2)
			out = append(out, v)
			current = append(current, r)
		} else {
			absent = append(absent, q.Code)
		}
	}
	slices.SortFunc(out, func(a, b obj) int { return cmp.Compare(num(b["pct"]), num(a["pct"])) })
	return obj{"date": day, "anchor": anchor, "rows": out, "absent": absent, "stats": summarize(current), "total": len(out) + len(absent), "note": "名单固定于起始日，涨跌幅为观察日当日。跨日价差未复权，不代表交易收益。"}, nil
}
func limitDays(s string) int {
	n, _ := strconv.Atoi(s)
	if n < 1 {
		n = 10
	}
	return min(n, 30)
}

func addStudies(bars []obj) {
	if len(bars) == 0 {
		return
	}
	for _, r := range bars {
		if prev := num(r["prev"]); prev > 0 {
			r["amp"] = round((num(r["high"])-num(r["low"]))/prev*100, 2)
			r["openPct"] = round((num(r["open"])/prev-1)*100, 2)
		}
	}
	closes, highs, lows := []float64{}, []float64{}, []float64{}
	volumes := make([]float64, 0, len(bars))
	for _, r := range bars {
		closes = append(closes, num(r["close"]))
		volumes = append(volumes, num(r["vol"]))
		highs = append(highs, num(r["high"]))
		lows = append(lows, num(r["low"]))
	}
	dif, dea, hist := calcMACD(closes, 12, 26, 9)
	k, d, j := calcKDJ(highs, lows, closes, 9, 3, 3)
	for key, values := range map[string][]float64{"vol5": fnSMA(volumes, 5), "vol10": fnSMA(volumes, 10), "ma5": fnSMA(closes, 5), "ma10": fnSMA(closes, 10), "ma20": fnSMA(closes, 20), "ma30": fnSMA(closes, 30), "ma60": fnSMA(closes, 60), "dif": dif, "dea": dea, "macd": hist, "k": k, "d": d, "j": j, "rsi": calcRSI(closes, 14)} {
		for i, n := range values {
			if !math.IsNaN(n) {
				bars[i][key] = round(n, 4)
			}
		}
	}
}
