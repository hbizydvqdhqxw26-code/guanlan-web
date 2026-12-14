package main

import (
	"crypto/sha256"
	"fmt"
	studies "guanlanweb/studies"
	"maps"
	"slices"
	"strings"
	"time"
)

// Both consumers use the same immutable five-session baseline, in lots/minute.
// The numerator belongs to the individual quote, never to a newer frame.
type volumePace struct {
	mean    map[string]float64
	minutes float64
}

func elapsedMinutes(clock string) float64 {
	if len(clock) == 5 {
		clock += ":00"
	}
	s := clockSec(clock)
	return float64(max(0, min(s-570*60, 7200))+max(0, min(s-780*60, 7200))) / 60
}

func (v volumePace) ratio(q quote) any {
	minutes := v.minutes
	if q.stamp != "" {
		minutes = elapsedMinutes(q.stamp)
	}
	if minutes <= 0 || q.Vol <= 0 || v.mean[q.Code] <= 0 {
		return nil
	}
	return round(studies.VolumeRatio(q.Vol/minutes, v.mean[q.Code]), 4)
}

func volumeDates(dates []string, day string) []string {
	i := slices.Index(dates, day)
	if i < 0 || i+6 > len(dates) {
		return nil
	}
	window := dates[i+1 : i+6]
	for j, d := range window {
		if d >= dates[i+j] {
			return nil
		}
	}
	return window
}

func (p *deskObservation) volumePace(dates, scope []string) volumePace {
	window := volumeDates(dates, p.date)
	if len(window) != 5 {
		return volumePace{}
	}
	book, err := openHistory()
	if err != nil {
		return volumePace{}
	}
	key := "volume-5:" + strings.Join(window, ",")
	if book != nil {
		scope = slices.Sorted(slices.Values(scope))
		key += fmt.Sprintf(":%s:%x", book.key(), sha256.Sum256([]byte(strings.Join(scope, ","))))
	}
	mean, _ := memo(key, 12*time.Hour, func() (map[string]float64, error) {
		if book != nil && book.covered(window[0]) && dateID(window[4]) <= book.last() {
			return p.indexedVolume(book, window, scope)
		}
		var days [5]table
		var needAliases bool
		for j, d := range window {
			raw, err := rawMarketDay(d)
			if err != nil {
				return nil, err
			}
			days[j] = raw
			for _, r := range raw.Items {
				if len(r) > 0 && strings.HasSuffix(str(r[0]), ".BJ") && !strings.HasPrefix(str(r[0]), "92") {
					needAliases = true
					break
				}
			}
		}
		var mapping table
		var err error
		if needAliases {
			mapping, err = ts("bse_mapping", params{}, "o_code,n_code", 24*time.Hour)
		}
		return meanLots(days, window, mapping), err
	})
	clock := p.until
	if p.replay && p.end != "" {
		clock = p.end
	}
	return volumePace{mean, elapsedMinutes(clock)}
}

// Use the raw volume even if that row has no valid reference, OHLC or valuation.
// Old and new Beijing identifiers share a history, but not a second daily vote.
func meanLots(days [5]table, dates []string, mapping table) map[string]float64 {
	alias := map[string]string{}
	for _, r := range mapping.Items {
		if len(r) == 2 && strings.HasSuffix(str(r[0]), ".BJ") && strings.HasSuffix(str(r[1]), ".BJ") {
			alias[str(r[0])] = str(r[1])
		}
	}
	sums := map[string]float64{}
	for j, t := range days {
		seen := map[string]bool{}
		for _, r := range t.Items {
			if len(r) < 9 || r[1] != dates[j] || !aShare(str(r[0])) {
				continue
			}
			code := str(r[0])
			if a := alias[code]; a != "" {
				code = a
			}
			if seen[code] || !numberPresent(r[8]) || num(r[8]) <= 0 {
				delete(sums, code)
			} else if j == 0 || sums[code] > 0 {
				sums[code] += num(r[8])
			}
			seen[code] = true
		}
		for c := range sums {
			if !seen[c] {
				delete(sums, c)
			}
		}
	}
	for c, total := range sums {
		sums[c] = total / (5 * 240)
	}
	for old, current := range alias {
		if v := sums[current]; v > 0 {
			sums[old] = v
		}
	}
	return sums
}

// Exactly five exchange sessions, not the last five non-suspended bars.
func (p *deskObservation) indexedVolume(book *historyBook, window, scope []string) (map[string]float64, error) {
	gaps := historyGaps{}
	wanted := map[uint32]bool{}
	for _, day := range window {
		wanted[dateID(day)] = true
	}
	first, last := dateID(window[4]), dateID(window[0])
	sums := map[string]float64{}
	read := func(code string, repair bool) error {
		id := identifier(book.index.Aliases, code)
		pts, err := book.points(id, first, last)
		if err != nil {
			return err
		}
		missing := maps.Clone(wanted)
		total := 0.
		for _, pt := range pts {
			if !wanted[pt.Day] {
				continue
			}
			if pt.suspended() {
				return nil
			}
			if n := pt.V[histVolume]; n > 0 {
				total += n
				delete(missing, pt.Day)
			} else if pt.Flags&(1<<histVolume) != 0 || n == 0 {
				return nil
			}
		}
		if len(missing) == 0 {
			sums[code] = total / (5 * 240)
		} else if repair {
			for day := range missing {
				gaps.check(id, emptyPoint(day), 1<<histVolume)
			}
		}
		return nil
	}
	for _, code := range scope {
		if p.identity != nil && dateID(p.identity.listDates[code]) > first {
			continue
		}
		if err := read(code, true); err != nil {
			return sums, err
		}
	}
	fresh, err := gaps.fill(book)
	if fresh != book {
		book = fresh
		for _, code := range scope {
			if sums[code] == 0 && (p.identity == nil || dateID(p.identity.listDates[code]) <= first) {
				if e := read(code, false); e != nil {
					return sums, e
				}
			}
		}
	}
	return sums, err
}
