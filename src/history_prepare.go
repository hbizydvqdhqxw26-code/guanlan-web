package main

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"io"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

const suspensionColumns = "ts_code,trade_date,suspend_timing,suspend_type"
const turnoverColumns = "ts_code,trade_date,turnover_rate"

var historyFields = map[string]string{
	"daily": dailyFields, "adj_factor": factorColumns, "daily_basic": turnoverColumns, "suspend_d": suspensionColumns,
	"trade_cal": "cal_date", "bse_mapping": "o_code,n_code", "stk_limit": "ts_code,trade_date,pre_close,up_limit,down_limit",
}

type historySource struct {
	API                    string
	Params                 params
	Fields, Origin, SHA256 string
	Revision               bool
}

func (s historySource) path() string {
	hash := sha256.Sum256([]byte("ts2" + s.API + string(toJSON(s.Params)) + s.Fields))
	return filepath.Join(dir, fmt.Sprintf("%x.gz", hash[:16]))
}
func (s historySource) load() (table, error) {
	var t table
	columns := strings.Split(s.Fields, ",")
	projected := s.API == "daily" && s.Fields != dailyFields
	if projected {
		if len(columns) < 3 || columns[0] != "ts_code" || columns[1] != "trade_date" {
			return t, fmt.Errorf("历史日线缺少身份列")
		}
		for _, col := range columns[2:] {
			if !slices.Contains(strings.Split(dailyFields, ",")[2:], col) {
				return t, fmt.Errorf("历史日线未知列 %s", col)
			}
		}
	} else if s.Fields == "" || historyFields[s.API] != s.Fields {
		return t, fmt.Errorf("历史字段不匹配")
	}
	raw, e := os.ReadFile(s.path())
	if e != nil {
		return t, e
	}
	if fmt.Sprintf("%x", sha256.Sum256(raw)) != s.SHA256 {
		return t, fmt.Errorf("摘要不匹配")
	}
	z, e := gzip.NewReader(bytes.NewReader(raw))
	if e != nil {
		return t, e
	}
	defer z.Close()
	data, e := io.ReadAll(z)
	if e != nil {
		return t, e
	}
	if e = json.Unmarshal(data, &t); e != nil {
		return t, e
	}
	n := len(t.Items)
	if t.Has_more || n >= rowLimit(s.API) || n == 0 && s.API != "suspend_d" || n != 0 && strings.Join(t.Fields, ",") != s.Fields {
		return t, fmt.Errorf("截断、空表或列序异常")
	}
	p := s.Params
	if s.API == "trade_cal" && (p["is_open"] != "1" || p["exchange"] != "SSE") {
		return t, fmt.Errorf("交易日历来源不符")
	}
	for _, r := range t.Items {
		if len(r) != len(t.Fields) {
			return t, fmt.Errorf("残行")
		}
		if s.API == "bse_mapping" {
			continue
		}
		day := str(r[0])
		if s.API != "trade_cal" {
			if p["ts_code"] != "" && p["ts_code"] != day {
				return t, fmt.Errorf("证券不匹配 %s", day)
			}
			day = str(r[1])
		}
		if len(day) != 8 || dateID(day) == 0 || p["trade_date"] != "" && day != p["trade_date"] || day < p["start_date"] || p["end_date"] != "" && day > p["end_date"] {
			return t, fmt.Errorf("越界 %s", day)
		}
	}
	if projected {
		full := strings.Split(dailyFields, ",")
		for i, row := range t.Items {
			aligned := make([]any, len(full))
			for j, col := range columns {
				aligned[slices.Index(full, col)] = row[j]
			}
			t.Items[i] = aligned
		}
		t.Fields = full
	}
	return t, nil
}

func pointFromRow(api string, r []any) dailyPoint {
	p := emptyPoint(dateID(str(r[1])))
	set := func(i, j int) {
		if v, ok := r[j].(float64); ok {
			p.V[i] = v
		}
	}
	switch api {
	case "daily":
		if r[8] == 0.0 && r[9] == 0.0 {
			p.V[histVolume], p.V[histAmount] = 0, 0
			return p
		}
		for i := histOpen; i <= histPrev; i++ {
			set(i, i+2)
		}
		set(histVolume, 8)
		set(histAmount, 9)
		p.V[histAmount] = dailyYuan(p.V[histAmount])
		if p.V[histClose] > 0 || p.V[histVolume] > 0 || p.V[histAmount] > 0 {
			p.Flags |= hasTrade
		}
	case "adj_factor":
		set(histFactor, 2)
	case "daily_basic":
		set(histTurn, 2)
	case "stk_limit":
		if num(r[2]) > 0 {
			set(histPrev, 2)
			p.Flags |= fromBand
		}
	case "suspend_d":
		if r[3] == "R" {
			p.Flags |= resumed
		} else if r[3] == "S" && (r[2] == nil || r[2] == "") {
			p.Flags |= halted
		}
	}
	return p
}

type dayPoints map[string]dailyPoint

func (m dayPoints) add(c string, p dailyPoint) {
	if v, ok := m[c]; ok {
		v.merge(p)
		p = v
	}
	m[c] = p
}
func identifier(alias map[string]string, code string) string {
	if n := alias[code]; n != "" {
		return n
	}
	return code
}

func (b *historyBook) sources() ([]historySource, error) {
	var result []historySource
	for _, f := range b.files {
		raw, err := os.ReadFile(filepath.Join(b.root, f.File+".json"))
		if err != nil {
			return nil, err
		}
		var list []historySource
		if err = json.Unmarshal(raw, &list); err != nil {
			return nil, err
		}
		result = append(result, list...)
	}
	return result, nil
}

// Keep the binary layout. Limit pairs already live in verified raw sources;
// reads by symbol should not cause a second whole-market request per day.
func (b *historyBook) limitRanges() map[string][]historySource {
	ranges := map[string][]historySource{}
	sources, _ := b.sources()
	for _, s := range sources {
		if code := s.Params["ts_code"]; s.API == "stk_limit" && code != "" {
			code = identifier(b.index.Aliases, code)
			ranges[code] = append(ranges[code], s)
		}
	}
	return ranges
}

// CLI imports and targeted gap repairs publish the provenance, blocks and finally
// the index, under a single writer lock. Readers never see a partial batch.
func prepareHistory(input []historySource) (obj, error) {
	root := filepath.Join(dir, historyFolder)
	if e := os.MkdirAll(root, 0755); e != nil {
		return nil, e
	}
	lock := filepath.Join(root, "prepare.lock")
	if e := os.Mkdir(lock, 0700); e != nil {
		return nil, e
	}
	defer os.Remove(lock)
	b, e := openHistory()
	if e != nil {
		return nil, e
	}
	seen := map[string]string{}
	if b != nil {
		manifest, err := b.sources()
		if err != nil {
			return nil, err
		}
		for _, source := range manifest {
			seen[source.path()] = source.SHA256
		}
	}
	var idx historyIndex
	if b != nil {
		if e = json.Unmarshal(toJSON(b.index), &idx); e != nil {
			return nil, e
		}
	} else {
		idx = historyIndex{Version: 1, Aliases: map[string]string{}, Market: map[uint32]byte{}}
	}
	var sources []historySource
	var rejected []string
	groups := map[uint32][]historySource{}
	extra := map[uint32]dayPoints{}
	var cal []uint32
	var coveredSuspensions []params
	load := func(s historySource) (table, bool) {
		t, e := s.load()
		if e != nil {
			rejected = append(rejected, filepath.Base(s.path())+" "+e.Error())
			return table{}, false
		}
		sources = append(sources, s)
		return t, true
	}
	for _, s := range input {
		if s.Revision != input[0].Revision || s.Revision && s.Origin == "" {
			return nil, fmt.Errorf("修订单独导入，须注明来源")
		}
		if !s.Revision && s.SHA256 != "" && seen[s.path()] == s.SHA256 {
			continue
		}
		seen[s.path()] = s.SHA256
		switch s.API {
		case "bse_mapping":
			if t, ok := load(s); ok {
				for _, r := range t.Items {
					if aShare(str(r[0])) && aShare(str(r[1])) {
						idx.Aliases[str(r[0])] = str(r[1])
					}
				}
			}
		case "trade_cal":
			if t, ok := load(s); ok {
				for _, r := range t.Items {
					cal = append(cal, dateID(str(r[0])))
				}
			}
		default:
			key := dateID(s.Params["trade_date"])
			groups[key] = append(groups[key], s)
		}
	}
	for _, s := range groups[0] {
		t, ok := load(s)
		if !ok {
			continue
		}
		for _, r := range t.Items {
			code := identifier(idx.Aliases, str(r[0]))
			if !aShare(code) {
				continue
			}
			d := dateID(str(r[1]))
			if extra[d] == nil {
				extra[d] = dayPoints{}
			}
			extra[d].add(code, pointFromRow(s.API, r))
			if _, ok := groups[d]; !ok {
				groups[d] = nil
			}
		}
		if s.API == "suspend_d" && s.Params["ts_code"] == "" {
			coveredSuspensions = append(coveredSuspensions, s.Params)
		}
	}
	delete(groups, 0)
	days := make([]uint32, 0, len(groups))
	for d := range groups {
		days = append(days, d)
	}
	slices.Sort(days)
	rows := map[string][]dailyPoint{}
	for _, d := range days {
		m := extra[d]
		delete(extra, d)
		if m == nil {
			m = dayPoints{}
		}
		for _, s := range groups[d] {
			t, ok := load(s)
			if !ok {
				continue
			}
			if s.Params["ts_code"] == "" && s.Fields == historyFields[s.API] {
				idx.Market[d] |= historyMask(s.API)
			}
			for _, r := range t.Items {
				c := identifier(idx.Aliases, str(r[0]))
				if !aShare(c) {
					continue
				}
				m.add(c, pointFromRow(s.API, r))
			}
		}
		if len(m) > 0 {
			idx.Calendar = append(idx.Calendar, d)
		}
		for c, v := range m {
			rows[c] = append(rows[c], v)
		}
	}
	result := obj{"accepted": len(sources), "rejected": rejected}
	if len(sources) == 0 {
		return result, nil
	}
	if len(idx.Calendar) == 0 {
		return nil, fmt.Errorf("无历史交易日")
	}
	slices.Sort(idx.Calendar)
	lo, hi := idx.Calendar[0], idx.Calendar[len(idx.Calendar)-1]
	for _, d := range cal {
		if d >= lo && d <= hi {
			idx.Calendar = append(idx.Calendar, d)
		}
	}
	slices.Sort(idx.Calendar)
	idx.Calendar = slices.Compact(idx.Calendar)
	for _, p := range coveredSuspensions {
		for _, day := range idx.Calendar {
			if day >= dateID(p["start_date"]) && day <= dateID(p["end_date"]) {
				idx.Market[day] |= 4
			}
		}
	}
	// Compare only overlapping dates. A corrected full-day response often
	// changes a single stock. Do not invalidate every other adjusted prefix.
	if b != nil {
		var overlapConflicts int
		for code, incoming := range rows {
			if incoming[0].Day > b.last() {
				continue
			}
			prior, err := b.points(code, incoming[0].Day, incoming[len(incoming)-1].Day)
			if err != nil {
				return nil, err
			}
			keep := incoming[:0]
			i := 0
			for _, v := range incoming {
				for i < len(prior) && prior[i].Day < v.Day {
					i++
				}
				if i < len(prior) && prior[i].Day == v.Day {
					current := prior[i]
					if sources[0].Revision {
						current.revise(v)
					} else {
						current.merge(v)
					}
					if current.Flags == prior[i].Flags && slices.EqualFunc(current.V[:], prior[i].V[:], func(x, y float64) bool { return x == y || math.IsNaN(x) && math.IsNaN(y) }) {
						continue
					}
					if current.Flags&^prior[i].Flags&((1<<histWidth)-1) != 0 {
						overlapConflicts++
					}
				}
				keep = append(keep, v)
			}
			if len(keep) == 0 {
				delete(rows, code)
			} else {
				rows[code] = keep
			}
		}
		result["overlapConflicts"] = overlapConflicts
		if len(rows) == 0 && sources[0].Revision {
			return result, nil
		}
	}
	seg, e := publishSegment(root, rows, sources)
	if e != nil {
		return nil, e
	}
	seg.Revision = sources[0].Revision
	idx.Segments = append(idx.Segments, seg)
	if e = writeAtomicFile(filepath.Join(root, "index.json"), toJSON(idx)); e != nil {
		return nil, e
	}
	// Retire dated projections only after the index was published. Queries
	// which already hold an older book finish against that version.
	mu.Lock()
	for _, day := range days {
		if idx.Market[day]&historyMask("daily") != 0 {
			invalidateDay(dateKey(day), []string{"raw", "day", "summary", "desk|", "snapshot", "cycle", "scan:"})
		}
	}
	for key := range mem {
		if strings.HasPrefix(key, "recent") || strings.HasPrefix(key, "volume-5:") {
			delete(mem, key)
		}
	}
	mu.Unlock()
	wakeBoards()
	result["codes"], result["days"], result["rows"], result["conflicts"] = len(rows), len(idx.Calendar), seg.Rows, seg.Conflicts
	return result, nil
}
func historyMask(api string) byte {
	switch api {
	case "daily":
		return 1
	case "adj_factor":
		return 2
	case "suspend_d":
		return 4
	}
	return 0
}
func publishSegment(root string, rows map[string][]dailyPoint, sources []historySource) (historySegment, error) {
	meta := toJSON(sources)
	seg := historySegment{File: fmt.Sprintf("%x.bin", sha256.Sum256(meta)), Sources: len(sources), ByCode: map[string][]seriesBlock{}}
	path := filepath.Join(root, seg.File)
	tmp, e := os.CreateTemp(root, "build-*")
	if e != nil {
		return seg, e
	}
	defer os.Remove(tmp.Name())
	defer tmp.Close()
	writer := bufio.NewWriterSize(tmp, 1<<20)
	var codes []string
	for c := range rows {
		codes = append(codes, c)
	}
	slices.Sort(codes)
	buf := make([]byte, recordBytes*256)
	for _, code := range codes {
		for chunk := range slices.Chunk(rows[code], 256) {
			for i, p := range chunk {
				if p.Flags&((1<<histWidth)-1) != 0 {
					seg.Conflicts++
				}
				p.encode(buf[i*recordBytes:])
			}
			data := buf[:len(chunk)*recordBytes]
			block := seriesBlock{Offset: int64(seg.Rows) * recordBytes, Count: len(chunk), First: chunk[0].Day, Last: chunk[len(chunk)-1].Day, CRC: crc32.ChecksumIEEE(data)}
			if _, e = writer.Write(data); e != nil {
				return seg, e
			}
			seg.ByCode[code] = append(seg.ByCode[code], block)
			seg.Rows += len(chunk)
		}
	}
	if e = writer.Flush(); e != nil {
		return seg, e
	}
	if e = tmp.Sync(); e != nil {
		return seg, e
	}
	if e = tmp.Close(); e != nil {
		return seg, e
	}
	if e = os.Rename(tmp.Name(), path); e != nil {
		return seg, e
	}
	return seg, writeAtomicFile(path+".json", meta)
}
