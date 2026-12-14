package main

import (
	"encoding/json"
	"fmt"
	"maps"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

type memberList struct {
	Date          string   `json:"date"`
	Cutoff        string   `json:"cutoff"`
	AsOf          string   `json:"asof,omitempty"`
	Calculated    string   `json:"calculated"`
	Revision      string   `json:"revision"`
	Observation   obj      `json:"observation"`
	Codes         []string `json:"codes"`
	Pending       []string `json:"pending"`
	Unknown       int      `json:"unknown"`
	Partial       string   `json:"partial,omitempty"`
	SampleOnly    bool     `json:"sampleOnly,omitempty"`
	Reconstructed bool     `json:"reconstructed,omitempty"`
}
type boardState struct {
	memberList
	Scope     []string
	Uncertain []string
	Former    []string
	Last      string
}
type membershipChange struct {
	Code   string        `json:"code"`
	Kind   string        `json:"kind"`
	Reason stockDecision `json:"reason"`
}
type changeBatch struct {
	Previous    string             `json:"previous"`
	Date        string             `json:"date"`
	Cutoff      string             `json:"cutoff"`
	Calculated  string             `json:"calculated"`
	Revision    string             `json:"revision"`
	Observation obj                `json:"observation"`
	Scope       []string           `json:"scope,omitempty"`
	Changes     []membershipChange `json:"changes"`
}

func memberSet(codes []string) map[string]bool {
	set := make(map[string]bool, len(codes))
	for _, code := range codes {
		set[code] = true
	}
	return set
}

// Keep today's unknowns separate from the last definitive membership.
// Scope changes are observable only after a successful, complete directory read.
func advanceMembers(old boardState, revision string, data obj) (boardState, changeBatch, error) {
	rows, ok := data["decisions"].(decisions)
	// A pending daily publication can coexist with actual closing quotes
	// and independently published pools/funds. This is a partial observation.
	if !ok || data["historyError"] != nil && data["history"] == nil || data["error"] != nil && data["supplemented"] != true || data["directoryIncomplete"] == true {
		return old, changeBatch{}, fmt.Errorf("行情或证券范围未就绪，保留上次观察")
	}
	first := old.Revision != revision
	prior := old
	if first {
		prior = boardState{}
	}
	stamp := time.Now().UTC().Format(time.RFC3339Nano)
	meta, _ := data["observation"].(obj)
	cur := boardState{memberList: memberList{Date: str(data["date"]), Cutoff: str(data["cutoff"]), AsOf: str(data["asof"]), Observation: meta, Calculated: stamp, Revision: revision, Codes: []string{}, Pending: []string{}, SampleOnly: data["sampleOnly"] == true}, Scope: slices.Sorted(maps.Keys(rows)), Last: old.Last}
	if cur.SampleOnly {
		cur.Partial = "行情尚未覆盖全部证券"
	}
	if data["historyError"] != nil {
		cur.Partial = "部分历史输入不可用"
	}
	batch := changeBatch{old.Last, cur.Date, cur.Cutoff, stamp, revision, meta, nil, []membershipChange{}}
	if first || !slices.Equal(cur.Scope, prior.Scope) {
		batch.Scope = cur.Scope
	}
	active, former, pending := memberSet(prior.Codes), memberSet(prior.Former), memberSet(prior.Pending)
	change := func(code, kind string) {
		batch.Changes = append(batch.Changes, membershipChange{code, kind, rows[code]})
	}
	for _, code := range cur.Scope {
		keep := active[code]
		switch rows[code].State {
		case "hit":
			if !keep {
				kind := "enter"
				if first {
					kind = "initial"
				} else if former[code] {
					kind = "reenter"
				}
				change(code, kind)
			} else if pending[code] {
				change(code, "confirmed")
			}
			keep = true
			delete(former, code)
		case "miss":
			if keep {
				change(code, "exit")
				former[code] = true
			}
			keep = false
		case "unknown":
			cur.Unknown++
			cur.Uncertain = append(cur.Uncertain, code)
			if keep {
				cur.Pending = append(cur.Pending, code)
				if !pending[code] {
					change(code, "pending")
				}
			}
		default:
			return old, changeBatch{}, fmt.Errorf("无效判断 %s", code)
		}
		if keep {
			cur.Codes = append(cur.Codes, code)
		}
	}
	for _, code := range prior.Scope {
		if _, ok := rows[code]; !ok {
			if active[code] {
				former[code] = true
			}
			change(code, "removed")
		}
	}
	cur.Former = slices.Sorted(maps.Keys(former))
	return cur, batch, nil
}

// The only commit point is the atomic snapshot. It points at immutable
// change batches, so a failed write cannot expose half of a transition.
func boardDir(id string) string {
	return filepath.Join(dir, "board-observations", contentID([]byte(id)))
}
func readBoard(id string) (boardState, error) {
	var s boardState
	data, e := os.ReadFile(filepath.Join(boardDir(id), "current.json"))
	if os.IsNotExist(e) {
		return s, nil
	}
	if e != nil {
		return s, e
	}
	if json.Unmarshal(data, &s) != nil || s.Codes == nil || !sampleName.MatchString(s.Last) {
		return s, fmt.Errorf("成员记录损坏，已保留原文件")
	}
	return s, nil
}
func publishBoard(id, revision string, data obj) error {
	old, e := readBoard(id)
	if e != nil {
		return e
	}
	cur, batch, e := advanceMembers(old, revision, data)
	if e != nil {
		return e
	}
	root := boardDir(id)
	if e = os.MkdirAll(root, 0700); e != nil {
		return e
	}
	if old.Revision != revision || !slices.Equal(old.Scope, cur.Scope) || len(batch.Changes) > 0 {
		raw := toJSON(batch)
		cur.Last = contentID(raw)
		if e = writeAtomicFile(filepath.Join(root, cur.Last+".json"), raw); e != nil {
			return e
		}
	}
	return writeAtomicFile(filepath.Join(root, "current.json"), toJSON(cur))
}
func boardHistory(id, cursor, code string) (obj, error) {
	if !watchID.MatchString(id) || code != "" && !validCode.MatchString(code) {
		return nil, fmt.Errorf("板块或证券代码无效")
	}
	if cursor == "" {
		s, e := readBoard(id)
		if e != nil {
			return nil, e
		}
		cursor = s.Last
	}
	pages := []changeBatch{}
	for count := 0; cursor != "" && count < 32; count++ {
		if !sampleName.MatchString(cursor) {
			return nil, fmt.Errorf("无效的成员记录")
		}
		data, e := os.ReadFile(filepath.Join(boardDir(id), cursor+".json"))
		var batch changeBatch
		if e != nil || contentID(data) != cursor || json.Unmarshal(data, &batch) != nil {
			return nil, fmt.Errorf("成员记录校验失败")
		}
		cursor = batch.Previous
		if code != "" {
			batch.Changes = slices.DeleteFunc(batch.Changes, func(c membershipChange) bool { return c.Code != code })
			if len(batch.Changes) == 0 {
				continue
			}
		}
		pages = append(pages, batch)
	}
	return obj{"batches": pages, "next": cursor}, nil
}
func queryMembers(p url.Values) (any, error) {
	id := p.Get("members")
	book, e := watchTransaction(nil)
	if e != nil {
		return nil, e
	}
	i := slices.IndexFunc(book.Boards, func(v watchSpec) bool { return v.ID == id })
	if i < 0 {
		return nil, fmt.Errorf("动态板块不存在")
	}
	board := book.Boards[i]
	last, e := readBoard(id)
	if e != nil {
		return nil, e
	}
	day := strings.ReplaceAll(p.Get("date"), "-", "")
	if day == "" && !p.Has("until") || day == last.Date && !p.Has("until") {
		if last.Revision == "" {
			if issue, ok := boardIssues.Load(id); ok {
				return nil, fmt.Errorf("%s", issue)
			}
			return nil, fmt.Errorf("成员计算中")
		}
		if issue, ok := boardIssues.Load(id); ok {
			last.Partial = issue.(string)
		} else if last.Revision != board.Revision {
			last.Partial = "新条件计算中，显示上次观察"
		}
		return last.memberList, nil
	}
	dates, e := calendar()
	if e != nil {
		return nil, e
	}
	if !slices.Contains(dates, day) {
		return nil, fmt.Errorf("不在交易日历内")
	}
	if day == dates[0] && !p.Has("until") {
		return nil, fmt.Errorf("等待服务端成员观察")
	}
	args, spec, empty, e := boardRequest(board, book.Groups)
	if e != nil {
		return nil, e
	}
	if p.Has("until") {
		args.Set("until", p.Get("until"))
	}
	data, e := boardTable(dates, day, args, spec, empty)
	if e != nil {
		return nil, e
	}
	rebuilt, _, e := advanceMembers(boardState{}, board.Revision, data)
	rebuilt.Reconstructed = true
	return rebuilt.memberList, e
}
