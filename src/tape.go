package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

// The feed is the sole writer. One complete JSON line commits a sampled
// aggregate or its enrichment. Never serialize a frame, depth or universe.
type tapeLog struct {
	day     string
	lastID  string
	offset  int64
	pending []byte
	err     error
}

func observationDir(day string) (string, error) {
	if _, err := time.Parse("20060102", day); err != nil {
		return "", fmt.Errorf("归档日期须为 YYYYMMDD")
	}
	return filepath.Join(dir, "observations", day), nil
}

func readTape(day string, latest bool) ([]obj, int64, error) {
	root, err := observationDir(day)
	if err != nil {
		return nil, 0, err
	}
	rows := []obj{}
	f, err := os.Open(filepath.Join(root, "tape.jsonl"))
	if os.IsNotExist(err) {
		return rows, 0, nil
	}
	if err != nil {
		return nil, 0, err
	}
	defer f.Close()
	reader := bufio.NewReader(f)
	var offset int64
	for {
		line, e := reader.ReadBytes('\n')
		if e == io.EOF {
			return rows, offset, nil // Ignore an uncommitted final line.
		}
		if e != nil {
			return nil, 0, e
		}
		var point obj
		if json.Unmarshal(line, &point) != nil || str(point["sampledAt"]) == "" || str(point["version"]) == "" {
			return nil, 0, fmt.Errorf("观察记录损坏，偏移 %d", offset)
		}
		offset += int64(len(line))
		n := len(rows)
		if n > 0 && rows[n-1]["sampledAt"] == point["sampledAt"] {
			if latest {
				rows[n-1] = point
			} else if point["version"] != rows[n-1]["version"] {
				rows[n-1]["enrichment"] = point
			}
		} else {
			rows = append(rows, point)
		}
	}
}

// Keep archive-only metadata out of every live /observe response.
func trimTapePoint(point obj) {
	delete(point, "exceptions")
	delete(point, "basis")
	delete(point, "sampleId")
	delete(point, "marketAt")
}

// Restore just the curve. The comparison window and the six recent frames
// cannot be inferred from aggregate counts.
func (a *tapeLog) restore(day string) []obj {
	rows, offset, err := readTape(day, true)
	*a = tapeLog{day: day, offset: offset, err: err}
	if err != nil {
		a.offset = -1
	}
	if n := len(rows); n > 0 {
		a.lastID = str(rows[n-1]["sampleId"])
		for _, p := range rows {
			trimTapePoint(p)
		}
	}
	return rows
}

func (a *tapeLog) write() error {
	if a.offset < 0 {
		return a.err
	}
	root, e := observationDir(a.day)
	if e != nil {
		return e
	}
	if e = os.MkdirAll(root, 0700); e != nil {
		return e
	}
	f, e := os.OpenFile(filepath.Join(root, "tape.jsonl"), os.O_CREATE|os.O_WRONLY, 0600)
	if e != nil {
		return e
	}
	defer f.Close()
	if _, e = f.WriteAt(a.pending, a.offset); e != nil {
		return e
	}
	end := a.offset + int64(len(a.pending))
	// Only an unfinished last line can extend beyond the committed prefix.
	if stat, e := f.Stat(); e != nil {
		return e
	} else if stat.Size() > end {
		if e = f.Truncate(end); e != nil {
			return e
		}
	}
	if e = f.Sync(); e != nil {
		return e
	}
	a.offset = end
	a.pending = nil
	return nil
}

// Called by the producer after publishing. Disk latency never holds the
// quote readers' lock. A failed write is retried at the same offset.
func (q *quoteFeed) flushTape() {
	a := q.archive
	if a == nil || len(a.pending) == 0 {
		return
	}
	err := a.write()
	q.mu.Lock()
	a.err = err
	q.mu.Unlock()
}

// Use the publication clock to enforce replay cutoffs and the market clock
// for plotting. A post-close publication never creates a new trading slot.
func sessionTape(rows []obj, day, ceiling string) []obj {
	out := make([]obj, 0, len(rows))
	for _, r := range rows {
		stamp := str(r["sampledAt"])
		if !strings.HasPrefix(stamp, iso(day)+" ") || len(stamp) < 19 || !strings.HasPrefix(str(r["version"]), iso(day)+" ") {
			continue
		}
		tm := str(r["time"])
		if len(tm) != 8 || tm < "09:30:00" || tm > "15:00:00" || tm > "11:30:00" && tm < "13:00:00" || stamp[11:19] > "15:00:00" || stamp[11:19] > "11:30:00" && stamp[11:19] < "13:00:00" {
			continue
		}
		if ceiling != "" && (tm > ceiling+":00" || str(r["version"]) > iso(day)+" "+ceiling+":00.000000000" || stamp > iso(day)+" "+ceiling+":00.000000000") {
			continue
		}
		if len(out) > 0 && tm < str(out[len(out)-1]["time"]) {
			continue
		}
		if len(out) > 0 && tm == out[len(out)-1]["time"] {
			out = out[:len(out)-1]
		}
		// Only the columns used by the pulse charts travel on this path.
		pt := obj{}
		for _, k := range []string{"time", "up", "flat", "down", "median", "total", "expected", "atUp", "atDown", "offHigh", "atLimitPct", "sampleOnly", "stIncomplete", "height", "promotion"} {
			if r[k] != nil {
				pt[k] = r[k]
			}
		}
		out = append(out, pt)
	}
	return out
}

// Use the existing minute store and computation. A small chart never starts
// a second universe download or enters the background repair queue.
func panelCurve(day, prev, end string, observed []obj, blind bool) ([]obj, string, error) {
	ceiling := ""
	if blind {
		ceiling = end
	}
	if len(observed) > 0 {
		if rows := sessionTape(observed, day, ceiling); len(rows) > 0 {
			return rows, "实采", nil
		}
	}
	key := "intraday-v14-curve-" + dir + day + ceiling + "|" + end
	type curve struct {
		rows   []obj
		source string
	}
	c, e := memo(key, postTTL(day, 15*time.Minute), func() (curve, error) {
		rows, _, err := readTape(day, !blind)
		if points := sessionTape(rows, day, ceiling); len(points) > 0 {
			return curve{points, "实采"}, nil
		}
		slots := sessionKeys(observationStep, end)
		if len(slots) == 0 {
			return curve{}, errNoReplay
		}
		through := slots[len(slots)-1]
		process, ok := published[processResult](processKey(day, through, observationStep))
		if !ok {
			bands, _ := priceBands(day)
			prior, _ := limitList(prev)
			var failure error
			process, failure = processMinutes(day, through, observationStep, bands, prior["zt"], true)
			if failure != nil {
				if err != nil {
					return curve{}, err
				}
				return curve{}, failure
			}
		}
		return curve{process.Rows, "15 分钟重建"}, err
	})
	return c.rows, c.source, e
}

// Curves use only the archive or existing local minute assets. In particular,
// opening a dated curve must not trigger a full-universe replay request.
func pulseSelection(dates []string, day string, p url.Values) (obj, error) {
	if p.Has("group") || p.Get("mode") != "" && (p.Get("mode") != "live" || day != "" || p.Has("until")) {
		return nil, fmt.Errorf("走势查询时点无效")
	}
	if day == "" {
		day = dates[0]
	}
	if !slices.Contains(dates, day) {
		return nil, fmt.Errorf("无此交易日")
	}
	if p.Has("idx") {
		n, e := strconv.Atoi(p.Get("idx"))
		if e != nil || n < 0 || n >= len(indices) {
			return nil, fmt.Errorf("指数序号无效")
		}
	}
	prev := previousDay(dates, day)
	if prev == "" {
		return nil, fmt.Errorf("缺上个交易日")
	}
	end := cutoff(day, now())
	replay := p.Has("until")
	stamp := p.Get("asof")
	if replay {
		end = p.Get("until")
		if stamp != "" || !validEnd(end, replayCeiling(day)) {
			return nil, fmt.Errorf("观察截止时间无效或尚未到达")
		}
	}
	v := obj{"date": day, "previous": prev, "cutoff": end, "replay": replay}
	if !replay && (day == today() || stamp != "" || p.Has("mode")) {
		f, err := stream.read(stamp)
		if err == nil && f.date == day {
			v["observed"] = f.observed
			v["observation"] = f.observation(true, nil)
			if stamp != "" && len(f.end) >= 5 {
				v["cutoff"] = min(end, f.end[:5])
				v["pinned"] = true
			}
		} else if stamp != "" || p.Has("mode") {
			return nil, fmt.Errorf("当日指定快照不可用")
		}
	}
	return v, nil
}
func panelPulse(v obj, dates []string, side string) obj {
	day, prev, end := str(v["date"]), str(v["previous"]), str(v["cutoff"])
	observed, _ := v["observed"].([]obj)
	var a, b []obj
	var src, ref string
	var e1, e2 error
	parallel(func() {
		if side != "previous" {
			if v["pinned"] == true {
				a = sessionTape(observed, day, "")
				if len(a) > 0 {
					src = "实采"
					return
				}
			}
			a, src, e1 = panelCurve(day, prev, end, observed, v["replay"] == true || v["pinned"] == true)
		}
	}, func() {
		if side != "today" {
			b, ref, e2 = panelCurve(prev, previousDay(dates, prev), "15:00", nil, false)
		}
	})
	out := obj{"date": day, "previous": prev, "cutoff": end, "rows": a, "previousRows": b, "source": src, "previousSource": ref, "observation": v["observation"]}
	if e1 != nil {
		out["unavailable"] = e1.Error()
	}
	if e2 != nil {
		out["previousError"] = e2.Error()
	}
	return out
}
