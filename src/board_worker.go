package main

import (
	"context"
	"fmt"
	"log"
	"net/url"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

// One consumer follows the existing quote clock. Notifications coalesce
// while a scan is running. There is no independent market poller.
var boardWake = make(chan struct{}, 1)
var boardIssues sync.Map

func wakeBoards() {
	select {
	case boardWake <- struct{}{}:
	default:
	}
}

// Existing watchlists predate definition snapshots. Freeze them at first
// service use, never by rewriting an older observation.
func workerBook() (watchBook, error) {
	watchMu.Lock()
	defer watchMu.Unlock()
	path := filepath.Join(dir, "watchlists.json")
	book, e := loadBook(path)
	if e != nil {
		return book, e
	}
	changed := false
	for _, list := range [][]watchSpec{book.Boards, book.Plans} {
		for i := range list {
			if list[i].Revision != "" {
				continue
			}
			if err := freezeScreen(&list[i]); err != nil {
				boardIssues.Store(list[i].ID, err.Error())
				continue
			}
			changed = true
		}
	}
	if changed {
		book.Version++
		e = writeAtomicFile(path, toJSON(book))
	}
	return book, e
}

func boardTable(dates []string, day string, p url.Values, s tableRequest, empty bool) (obj, error) {
	if empty {
		clock := p.Get("until")
		if clock == "" {
			clock = cutoff(day, now())
		}
		return obj{"date": day, "cutoff": clock, "decisions": decisions{}, "observation": obj{"kind": "emptyScope", "marketAt": iso(day) + " " + clock}}, nil
	}
	return executeTable(dates, day, p, s)
}

// Only throttle quote-only updates of large full-prefix scans. A different
// definition, scope, phase, history or close publication bypasses this delay.
const fullBoardInterval = 30 * time.Second

type boardRun struct {
	basis, key string
	after      time.Time
}
type boardWorker struct {
	previous map[string]boardRun
	wake     time.Time
}

func (w *boardWorker) deferQuote(id, basis string, at time.Time) bool {
	last := w.previous[id]
	if last.basis != basis || !at.Before(last.after) {
		return false
	}
	if w.wake.IsZero() || last.after.Before(w.wake) {
		w.wake = last.after
	}
	return true
}

// watchTransaction and the publish decision must have the same lock.
// The expensive computation runs outside it.
func publishIfCurrent(version int, v watchSpec, data obj) (bool, error) {
	watchMu.Lock()
	defer watchMu.Unlock()
	current, err := loadBook(filepath.Join(dir, "watchlists.json"))
	if err != nil {
		return false, err
	}
	if current.Version != version || !slices.ContainsFunc(current.Boards, func(item watchSpec) bool { return item.ID == v.ID && item.Revision == v.Revision }) {
		wakeBoards()
		return false, nil
	}
	return true, publishBoard(v.ID, v.Revision, data)
}

// A completed-only formula may share a result across quote frames. A
// current-price test anywhere in the predicate restores the frame dependency.
func (s tableRequest) completedOnly() bool {
	if s.where == nil || len(s.plan.scalars) != 0 || len(s.conditions) != 0 {
		return false
	}
	var check func(tableFilter) bool
	check = func(t tableFilter) bool {
		if t.Field != "" {
			return slices.ContainsFunc(s.formulas, func(f tableFormula) bool {
				return f.ID == t.Field && f.Completed && f.program.WindowOnly()
			})
		}
		for _, child := range t.All {
			if !check(child) {
				return false
			}
		}
		for _, child := range t.Any {
			if !check(child) {
				return false
			}
		}
		return true
	}
	return check(*s.where)
}

func (s tableRequest) boardKey(day string, status obj, close map[string]uint64) string {
	parts := []any{day, status["phase"], cutoff(day, now()) >= "15:00", close["daily"]}
	if !s.completedOnly() {
		parts = append(parts, status["at"])
	}
	if s.plan.bars > 0 {
		if b, e := openHistory(); e == nil {
			parts = append(parts, b.key())
		}
	}
	if s.anyOf("turnover", "volume_ratio", "pe_ttm", "pb", "float_mv", "total_mv", "float_shares", "total_shares") {
		parts = append(parts, "basic", close["daily_basic"])
	}
	if s.anyOf("main_net", "main_net_pct") {
		parts = append(parts, "funds", close["moneyflow_dc"])
	}
	if s.anyOf("in_zt", "in_dt", "in_zb", "board_count", "promoted", "first_seal", "last_seal", "seal_breaks", "seal_fund", "seal_amount_ratio", "seal_mv_ratio") {
		parts = append(parts, "pool", close["limit_list_d"])
	}
	return contentID(toJSON(parts))
}

func (w *boardWorker) refresh(ctx context.Context, book watchBook, status obj, close map[string]uint64) {
	w.wake = time.Time{}
	if len(book.Boards) == 0 {
		w.previous = nil
		return
	}
	dates, e := calendar()
	if e != nil || len(dates) == 0 {
		for _, v := range book.Boards {
			boardIssues.Store(v.ID, "交易日历不可用，保留上次观察")
		}
		return
	}
	day := dates[0]
	next := map[string]boardRun{}
	type result struct {
		data obj
		err  error
	}
	shared := map[string]result{}
	cycle := time.Now()
	for _, v := range book.Boards {
		if ctx.Err() != nil {
			return
		}
		if v.Revision == "" {
			continue
		}
		p, s, empty, err := boardRequest(v, book.Groups)
		if err != nil {
			boardIssues.Store(v.ID, err.Error())
			continue
		}
		heavy := !empty && s.plan.full && len(s.plan.macd) == 0 && (p.Get("codes") == "" || strings.Count(p.Get("codes"), ",") >= 128)
		clock := status
		if heavy {
			clock = obj{"phase": status["phase"]}
		}
		basis := s.boardKey(day, clock, close)
		// Group code lists, enabled predicates and frozen indicator inputs form
		// the execution identity. Neither display fields nor sort order enter it.
		p.Del("definition")
		key := contentID(toJSON([]any{basis, p, empty, s.frozen}))
		if day == today() && cutoff(day, now()) < "15:00" && str(status["at"]) != "" && status["day"] == day {
			p.Set("asof", str(status["at"]))
		}
		run := boardRun{basis: v.Revision + key, key: key}
		if heavy && !s.completedOnly() {
			run.key += "|" + str(status["at"])
		}
		last := w.previous[v.ID]
		if last.basis == run.basis && last.key == run.key || heavy && w.deferQuote(v.ID, run.basis, cycle) {
			next[v.ID] = last
			continue
		}
		r, ok := shared[key]
		if !ok {
			r.data, r.err = boardTable(dates, day, p, s, empty)
			shared[key] = r
		}
		if ctx.Err() != nil {
			return
		}
		err = r.err
		if err == nil {
			var current bool
			current, err = publishIfCurrent(book.Version, v, r.data)
			if !current && err == nil {
				return
			}
		}
		if err != nil {
			boardIssues.Store(v.ID, fmt.Sprint(err))
			continue
		}
		next[v.ID] = run
		boardIssues.Delete(v.ID)
	}
	// One deadline per pass keeps equivalent boards eligible together.
	after := time.Now().Add(fullBoardInterval)
	for id, run := range next {
		if run.after.IsZero() {
			run.after = after
			next[id] = run
		}
	}
	w.previous = next
}

func runBoards(ctx context.Context) {
	var w boardWorker
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	var book watchBook
	reload := true
	for ctx.Err() == nil {
		if reload {
			var e error
			book, e = workerBook()
			if e != nil {
				log.Print("动态板块读取失败 ", e)
				book = watchBook{}
			}
			reload = false
		}
		stream.mu.RLock()
		status, changed := stream.statusLocked(), stream.changed
		close := map[string]uint64{}
		for k, n := range stream.boardRevisions {
			close[k] = n
		}
		stream.mu.RUnlock()
		w.refresh(ctx, book, status, close)
		// Flush a coalesced last quote even if the feed goes quiet.
		var due <-chan time.Time
		if !w.wake.IsZero() {
			due = time.After(time.Until(w.wake))
		}
		select {
		case <-due:
		case <-ctx.Done():
			return
		case <-boardWake:
			reload = true
		case <-changed:
		case <-ticker.C:
			reload = true
		}
	}
}

func boardMarkers(id, revision string, c chartWindow, dates []string, add func(string, string, string, string, []float64)) error {
	if !watchID.MatchString(id) {
		return fmt.Errorf("板块无效")
	}
	enter, exit := make([]float64, len(dates)), make([]float64, len(dates))
	cursor := ""
	for {
		data, e := boardHistory(id, cursor, c.code)
		if e != nil {
			return e
		}
		batches := data["batches"].([]changeBatch)
		for _, batch := range batches {
			if revision != "" && batch.Revision != revision || batch.Date > c.day || batch.Date == c.day && batch.Cutoff > c.until {
				continue
			}
			i, ok := slices.BinarySearch(dates, iso(batch.Date))
			if !ok {
				continue
			}
			for _, change := range batch.Changes {
				switch change.Kind {
				case "initial", "enter", "reenter":
					enter[i] = 1
				case "exit", "removed":
					exit[i] = 1
				}
			}
		}
		cursor = str(data["next"])
		if cursor == "" || len(dates) == 0 || len(batches) > 0 && iso(batches[len(batches)-1].Date) < dates[0] {
			break
		}
	}
	add("enter", "成员进入", "marker", "up", enter)
	add("exit", "成员退出", "marker", "down", exit)
	return nil
}
