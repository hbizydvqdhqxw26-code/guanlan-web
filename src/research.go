package main

import (
	"fmt"
	studies "guanlanweb/studies"
	"slices"
	"time"
)

type window struct{ Return, Vol *float64 }

func recent(day string) (map[string]window, error) {
	return memo("recent"+day, postTTL(day, 20*time.Minute), func() (map[string]window, error) {
		dates, e := calendar()
		i := slices.Index(dates, day)
		if e != nil || i < 0 || i+6 > len(dates) {
			return nil, fmt.Errorf("五日窗口不足")
		}
		var data [6]table
		var refs [6]map[string]float64
		var failures [6]error
		var jobs []func()
		for j, d := range dates[i : i+6] {
			jobs = append(jobs, func() {
				u := dailyUniverse(d)
				refs[j] = u.refs
				data[j], _, failures[j] = u.observeDaily()
			})
		}
		parallel(jobs...)
		// A missing day affects only windows that actually include that day.
		for j, err := range failures {
			if err != nil {
				data[j] = table{}
			}
		}
		res := rollingFive(data, dates[i:i+6], refs)
		builds.Add(1)
		return res, nil
	})
}

func rollingFive(data [6]table, dates []string, refs [6]map[string]float64) map[string]window {
	type item struct {
		prices, volumes   int
		current, vol, ret float64
	}
	m := map[string]item{}
	for j, v := range data {
		for _, r := range v.Items {
			if r[1] != dates[j] {
				continue
			}
			code := str(r[0])
			x := m[code]
			if j == 0 {
				x.ret = 1
			}
			if n := num(r[8]); n > 0 {
				if j == 0 {
					x.current = n
				} else {
					x.vol += n
				}
				x.volumes++
			}
			if ref, _ := reference(r[6], false, refs[j][code]); j < 5 && num(r[5]) > 0 && ref > 0 {
				x.ret *= num(r[5]) / ref
				x.prices++
			}
			m[code] = x
		}
	}
	out := map[string]window{}
	for code, x := range m {
		var w window
		if x.prices == 5 {
			v := round((x.ret-1)*100, 4)
			w.Return = &v
		}
		if x.volumes == 6 && x.vol > 0 {
			v := round(studies.VolumeRatio(x.current, x.vol/5), 4)
			w.Vol = &v
		}
		if w.Vol != nil || w.Return != nil {
			out[code] = w
		}
	}
	return out
}
