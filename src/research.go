package main

import (
	"encoding/json"
	"fmt"
	studies "guanlanweb/studies"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"sync"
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

var watchMu sync.Mutex

func watchlist(toggle string) ([]string, error) {
	watchMu.Lock()
	defer watchMu.Unlock()
	p := filepath.Join(dir, "watch.json")
	codes := []string{}
	b, e := os.ReadFile(p)
	if e == nil {
		if err := json.Unmarshal(b, &codes); err != nil {
			return nil, err
		}
	} else if !os.IsNotExist(e) {
		return nil, e
	}
	if toggle != "" {
		if i := slices.Index(codes, toggle); i >= 0 {
			codes = slices.Delete(codes, i, i+1)
		} else {
			codes = append(codes, toggle)
		}
		if e = os.WriteFile(p+".new", toJSON(codes), 0600); e != nil {
			return nil, e
		}
		if e = os.Rename(p+".new", p); e != nil {
			return nil, e
		}
	}
	return codes, nil
}
func toggleWatch(w http.ResponseWriter, r *http.Request) {
	webReads.add("watch.toggle")
	code := r.URL.Query().Get("code")
	if !validCode.MatchString(code) || r.Header.Get("X-Guanlan") != "watch" || r.Header.Get("Origin") != "http://"+r.Host {
		http.Error(w, "invalid watch request", 403)
		return
	}
	codes, e := watchlist(code)
	if e != nil {
		http.Error(w, e.Error(), 500)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(toJSON(obj{"codes": codes}))
}
