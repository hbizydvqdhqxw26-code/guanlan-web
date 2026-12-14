package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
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
