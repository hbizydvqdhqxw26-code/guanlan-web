package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"
)

type window struct{ Return, Vol float64 }

func recent(day string) (map[string]window, error) {
	return memo("recent"+day, 20*time.Minute, func() (map[string]window, error) {
		dates, e := calendar()
		i := slices.Index(dates, day)
		if e != nil || i < 0 || i+6 > len(dates) {
			return nil, fmt.Errorf("五日窗口不足")
		}
		var data [6]table
		var failures [6]error
		var jobs []func()
		for j, d := range dates[i : i+6] {
			jobs = append(jobs, func() { data[j], failures[j] = dailyData(d) })
		}
		parallel(jobs...)
		type item struct {
			count             int
			current, vol, ret float64
		}
		m := map[string]item{}
		for j, v := range data {
			if failures[j] != nil {
				return nil, failures[j]
			}
			for _, r := range v.Items {
				c := str(r[0])
				x := m[c]
				if str(r[1]) != dates[i+j] || num(r[8]) <= 0 || num(r[6]) <= 0 || x.count != j {
					continue
				}
				if j == 0 {
					x.ret = 1
					x.current = num(r[8])
				} else {
					x.vol += num(r[8])
				}
				if j < 5 {
					x.ret *= num(r[5]) / num(r[6])
				}
				x.count++
				m[c] = x
			}
		}
		res := map[string]window{}
		for c, x := range m {
			if x.count == 6 && x.vol > 0 {
				res[c] = window{round((x.ret-1)*100, 4), round(x.current*5/x.vol, 4)}
			}
		}
		builds.Add(1)
		return res, nil
	})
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
