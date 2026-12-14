package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

func contentID(data []byte) string {
	h := sha256.Sum256(data)
	return fmt.Sprintf("%x", h[:16])
}

// The market clock belongs to the input. Never substitute the time of a
// later read for a missing receipt time, or a replay cursor for a version.
func (f *frame) observation(live bool, values any) obj {
	kind, source, clock, received := "close", "daily", "15:00:00", f.received
	version := ""
	switch {
	case f.replay:
		kind, source, clock = "reconstruction", "stk_mins", f.end
	case live:
		kind, source, clock, version = "original", "rt_k", f.end, f.at
	case f.at != "":
		kind, source = "closing", "daily + rt_k"
		if f.end != "" {
			clock, source = f.end, "rt_k"
		}
	}
	if version == "" {
		version = contentID(toJSON([]any{kind, f.date, clock, values}))
	}
	meta := obj{"kind": kind, "source": source, "version": version}
	if len(f.date) == 8 && clock != "" {
		meta["marketAt"] = iso(f.date) + " " + clock
	}
	if received != "" {
		meta["acquiredAt"] = received
	}
	return meta
}

// A page is the exact rendered projection. The browser can save that page
// even after the feed window has moved on, without re-running any query.
type researchPage struct {
	Date        string   `json:"date"`
	Observation obj      `json:"observation"`
	Fields      []string `json:"fields"`
	Rows        []obj    `json:"rows"`
}

func (p researchPage) store(id string) (obj, error) {
	root, e := observationDir(p.Date)
	if e != nil {
		return nil, e
	}
	data := toJSON(p)
	if !slices.Contains([]string{"original", "close", "closing", "reconstruction"}, str(p.Observation["kind"])) || str(p.Observation["source"]) == "" ||
		!strings.HasPrefix(str(p.Observation["marketAt"]), iso(p.Date)+" ") || p.Rows == nil || (len(p.Rows) == 0 && (p.Observation["listHash"] != fmt.Sprintf("%x", sha256.Sum256(nil)) || p.Observation["error"] != nil)) || len(data) > 32<<20 || !slices.Contains(p.Fields, "code") || str(p.Observation["version"]) == "" || id != contentID(data) {
		return nil, fmt.Errorf("研究截面缺少字段、原始时点或版本已变化")
	}
	codes := map[string]bool{}
	for _, row := range p.Rows {
		c := str(row["code"])
		if !validCode.MatchString(c) || codes[c] {
			return nil, fmt.Errorf("研究截面证券代码重复或无效")
		}
		codes[c] = true
	}
	if e = os.MkdirAll(root, 0700); e != nil {
		return nil, e
	}
	path := filepath.Join(root, id+".json")
	if _, e = readSample(path, id); os.IsNotExist(e) {
		e = writeAtomicFile(path, data)
	}
	if e != nil {
		return nil, e
	}
	return obj{"date": p.Date, "id": id, "count": len(p.Rows), "observation": p.Observation}, nil
}

func saveResearch(w http.ResponseWriter, r *http.Request) (obj, error) {
	if r.Header.Get("X-Guanlan") != "archive" || r.Header.Get("Origin") != "http://"+r.Host {
		return nil, fmt.Errorf("仅允许本机显式保存")
	}
	args := r.URL.Query()
	if args.Get("save") == "1" {
		if args.Has("id") || args.Has("until") && args.Has("asof") {
			return nil, fmt.Errorf("保存时只能指定一种时点")
		}
		args.Del("save")
		args.Set("view", "table")
		if fields := args.Get("fields"); fields != "" && !slices.Contains(strings.Split(fields, ","), "code") {
			args.Set("fields", "code,"+fields)
		}
		if !args.Has("limit") {
			args.Set("limit", "6000")
		}
		v, err := query("screen", args)
		if err != nil {
			return nil, err
		}
		result := v.(obj)
		page := researchPage{str(result["date"]), result["observation"].(obj), result["fields"].([]string), result["rows"].([]obj)}
		return page.store(str(result["pageId"]))
	}
	var page researchPage
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<20))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&page) != nil || decoder.Decode(new(any)) != io.EOF {
		return nil, fmt.Errorf("研究截面格式无效")
	}
	id := args.Get("id")
	if args.Has("offset") || args.Has("limit") {
		// Slice the verified complete response locally even after its frame expires.
		first, e1 := strconv.Atoi(args.Get("offset"))
		count, e2 := strconv.Atoi(args.Get("limit"))
		if e1 != nil || e2 != nil || first < 0 || first >= len(page.Rows) || count < 1 || count > 6000 || page.Observation == nil || id != contentID(toJSON(page)) {
			return nil, fmt.Errorf("研究截面范围无效或内容已变化")
		}
		page.Observation["resultId"], page.Observation["offset"], page.Observation["total"] = id, first, len(page.Rows)
		page.Rows = page.Rows[first:min(len(page.Rows), first+count)]
		id = contentID(toJSON(page))
	}
	return page.store(id)
}

var sampleName = regexp.MustCompile("^[0-9a-f]{32}$")

func readSample(path, id string) (researchPage, error) {
	var sample researchPage
	data, e := os.ReadFile(path)
	if e != nil {
		return sample, e
	}
	if json.Unmarshal(data, &sample) != nil || contentID(toJSON(sample)) != id {
		return sample, fmt.Errorf("研究截面校验失败")
	}
	return sample, nil
}

// This route deliberately runs before calendar(), including misses. It
// never starts a quote request or silently rebuilds an unsaved observation.
func archiveQuery(p url.Values) (obj, error) {
	day := strings.ReplaceAll(p.Get("date"), "-", "")
	if day == "" {
		day = today()
	}
	root, e := observationDir(day)
	if e != nil {
		return nil, e
	}
	id, stamp := p.Get("id"), p.Get("asof")
	if p.Has("save") || p.Has("until") || id != "" && stamp != "" {
		return nil, fmt.Errorf("仅可按日期、截面编号或发布版本读取归档")
	}
	missing := obj{"date": day, "status": "not_retained", "kind": "original", "reason": "该原始版本未留存"}
	// Only a market timestamp can supply a matching cursor. Otherwise
	// offer the latest valid cut and identify it as a different view.
	fallback := func() (obj, error) {
		until := replayCeiling(day)
		missing["version"] = stamp
		missing["rebuildBasis"] = "最近可重建时点"
		if stamp != "" {
			points, _, err := readTape(day, false)
			if err != nil {
				return nil, err
			}
			for _, pt := range points {
				extra, _ := pt["enrichment"].(obj)
				if pt["version"] == stamp || extra["version"] == stamp {
					if clock := str(pt["time"]); len(clock) >= 5 {
						until = min(until, clock[:5])
						missing["rebuildBasis"] = "不晚于原观察的市场时间"
					}
					break
				}
			}
		}
		if slots := sessionKeys(observationStep, until); len(slots) > 0 {
			missing["rebuild"] = "observe date=" + day + " until=" + slots[len(slots)-1]
		}
		return missing, nil
	}
	if id != "" {
		if !sampleName.MatchString(id) {
			return nil, fmt.Errorf("截面编号无效")
		}
		page, err := readSample(filepath.Join(root, id+".json"), id)
		if os.IsNotExist(err) {
			return fallback()
		}
		if err != nil {
			return nil, err
		}
		return obj{"date": day, "id": id, "status": "saved", "fields": page.Fields, "observation": page.Observation, "rows": page.Rows, "count": len(page.Rows)}, nil
	}
	files, e := os.ReadDir(root)
	if e != nil && !os.IsNotExist(e) {
		return nil, e
	}
	samples := []obj{}
	for _, file := range files {
		key, ok := strings.CutSuffix(file.Name(), ".json")
		if !ok || !sampleName.MatchString(key) {
			continue
		}
		info, err := file.Info()
		if err != nil {
			return nil, err
		}
		if stamp != "" {
			sample, err := readSample(filepath.Join(root, file.Name()), key)
			if err != nil {
				return nil, err
			}
			if sample.Observation["version"] != stamp || sample.Observation["kind"] != "original" {
				continue
			}
		}
		samples = append(samples, obj{"id": key, "savedAt": info.ModTime().In(sh).Format(time.DateTime)})
	}
	if stamp != "" {
		if len(samples) > 0 {
			return obj{"date": day, "status": "saved", "kind": "original", "samples": samples, "version": stamp}, nil
		}
		if f, err := stream.read(stamp); err == nil && f.date == day {
			rows := []obj{}
			for _, q := range f.displayRows() {
				v := q.view()
				q.describeClose(day, v)
				rows = append(rows, v)
			}
			return obj{"date": day, "status": "recent", "observation": f.observation(true, nil), "rows": rows}, nil
		}
		return fallback()
	}
	rows, _, e := readTape(day, false)
	if e != nil {
		return nil, e
	}
	return obj{"date": day, "kind": "original", "samples": samples, "count": len(rows), "rows": rows}, nil
}
