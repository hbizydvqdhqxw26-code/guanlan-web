package main

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"math"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"sync"
	"sync/atomic"
	"time"
)

// A segment is an immutable projection of verified ts2 responses. The index is
// published last. Small corrections and new sessions add segments, never edit
// an in-use file. A reader holds the same index for its entire observation.
const historyFolder = "history-v1"
const (
	histOpen = iota
	histHigh
	histLow
	histClose
	histPrev
	histVolume
	histAmount
	histFactor
	histTurn
	histWidth
)
const (
	hasTrade uint32 = 1 << (16 + iota)
	halted
	resumed
	fromBand
)
const recordBytes = 8 + 8*histWidth

type dailyPoint struct {
	Day, Flags uint32
	V          [histWidth]float64
}

func emptyPoint(day uint32) dailyPoint {
	p := dailyPoint{Day: day}
	for i := range p.V {
		p.V[i] = math.NaN()
	}
	return p
}
func dateID(day string) uint32 { n, _ := strconv.Atoi(day); return uint32(n) }
func dateKey(n uint32) string  { return strconv.Itoa(int(n)) }
func (p dailyPoint) suspended() bool {
	return p.Flags&halted != 0 && p.Flags&resumed == 0 && p.Flags&hasTrade == 0
}

// Conflicting facts are quarantined per field. Only an explicit revision
// may supersede a reported numeric value, never an unrelated column.
func (p *dailyPoint) revise(v dailyPoint) {
	for i, n := range v.V {
		if math.IsNaN(n) {
			continue
		}
		p.Flags &^= 1 << i
		p.V[i] = math.NaN()
		if i == histPrev {
			p.Flags &^= fromBand
		}
	}
	if v.Flags&(halted|resumed) != 0 {
		p.Flags &^= halted | resumed
	}
	p.merge(v)
}
func (p *dailyPoint) merge(v dailyPoint) {
	oldBand := p.Flags&fromBand != 0
	hadPrev := p.V[histPrev] > 0
	for i, n := range v.V {
		mask := uint32(1 << i)
		if i == histPrev && v.Flags&fromBand != 0 && p.Flags&fromBand == 0 {
			if hadPrev {
				continue
			}
			p.V[i] = math.NaN()
		}
		if i == histPrev && p.Flags&fromBand != 0 && v.Flags&fromBand == 0 && n > 0 {
			p.V[i] = n
			p.Flags &^= fromBand
			continue
		}
		if (p.Flags|v.Flags)&mask != 0 || !math.IsNaN(n) && !math.IsNaN(p.V[i]) && p.V[i] != n {
			p.Flags |= mask
			p.V[i] = math.NaN()
		} else if !math.IsNaN(n) {
			p.V[i] = n
		}
	}
	if v.Flags&fromBand != 0 && (oldBand || !hadPrev) && p.V[histPrev] == v.V[histPrev] {
		p.Flags |= fromBand
	}
	p.Flags |= v.Flags &^ fromBand
}
func (p dailyPoint) encode(b []byte) {
	binary.LittleEndian.PutUint32(b, p.Day)
	binary.LittleEndian.PutUint32(b[4:], p.Flags)
	for i, v := range p.V {
		binary.LittleEndian.PutUint64(b[8+i*8:], math.Float64bits(v))
	}
}
func decodePoint(b []byte) dailyPoint {
	p := dailyPoint{Day: binary.LittleEndian.Uint32(b), Flags: binary.LittleEndian.Uint32(b[4:])}
	for i := range p.V {
		p.V[i] = math.Float64frombits(binary.LittleEndian.Uint64(b[8+i*8:]))
	}
	return p
}

type seriesBlock struct {
	Offset      int64
	First, Last uint32
	Count       int
	CRC         uint32
}
type historySegment struct {
	File      string
	Rows      int
	ByCode    map[string][]seriesBlock
	Sources   int
	Conflicts int
	Revision  bool
}
type historyIndex struct {
	Aliases  map[string]string
	Market   map[uint32]byte
	Version  int
	Calendar []uint32
	Segments []historySegment
}
type historyFile struct {
	*historySegment
	file  *os.File
	small []byte
}

// Decoded blocks belong to one immutable book. Calendar, effective-bar and
// chart windows slice the same verified data, including explicit revisions.
type historyBlocks struct {
	pages sync.Map
	bytes atomic.Int64
}

var historyBlockReads atomic.Int64

func (b *historyBook) block(f historyFile, q seriesBlock) ([]dailyPoint, error) {
	id := struct {
		file   string
		offset int64
	}{f.File, q.Offset}
	if page, ok := b.blocks.pages.Load(id); ok {
		return page.(func() ([]dailyPoint, error))()
	}
	read := sync.OnceValues(func() ([]dailyPoint, error) {
		buf, e := f.read(q)
		if e != nil {
			return nil, e
		}
		historyBlockReads.Add(1)
		points := make([]dailyPoint, q.Count)
		for i := range points {
			points[i] = decodePoint(buf[i*recordBytes:])
		}
		if b.blocks.bytes.Add(int64(len(buf))) > 64<<20 {
			b.blocks.pages.Clear()
			b.blocks.bytes.Store(0)
		}
		return points, nil
	})
	v, _ := b.blocks.pages.LoadOrStore(id, read)
	rows, err := v.(func() ([]dailyPoint, error))()
	if err != nil {
		b.blocks.pages.Delete(id)
	}
	return rows, err
}

type historyBook struct {
	limits      func() map[string][]historySource
	blocks      *historyBlocks
	index       historyIndex
	root        string
	generation  string
	files       []historyFile
	marketStart uint32
	isoDates    map[uint32]string
	dates       map[uint32]string
}

func (b *historyBook) key() string {
	if b == nil {
		return ""
	}
	return b.generation
}
func (b *historyBook) date(id uint32) string {
	if day := b.dates[id]; day != "" {
		return day
	}
	return dateKey(id)
}

var openBooks struct {
	sync.Mutex
	path  string
	stamp time.Time
	size  int64
	book  *historyBook
}

func openHistory() (*historyBook, error) {
	if dir == "" {
		return nil, nil
	}
	path := filepath.Join(dir, historyFolder, "index.json")
	openBooks.Lock()
	defer openBooks.Unlock()
	stat, err := os.Stat(path)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if openBooks.path == path && openBooks.stamp == stat.ModTime() && openBooks.size == stat.Size() {
		return openBooks.book, nil
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	b := &historyBook{blocks: new(historyBlocks), root: filepath.Dir(path), dates: map[uint32]string{}, generation: fmt.Sprintf("%x", sha256.Sum256(raw))}
	if err = json.Unmarshal(raw, &b.index); err != nil {
		return nil, err
	}
	if b.index.Version != 1 || !slices.IsSorted(b.index.Calendar) || len(b.index.Calendar) == 0 {
		return nil, fmt.Errorf("历史行情索引无效")
	}
	b.isoDates = map[uint32]string{}
	for _, d := range b.index.Calendar {
		if len(dateKey(d)) != 8 {
			return nil, fmt.Errorf("历史日期无效")
		}
		b.dates[d] = dateKey(d)
		b.isoDates[d] = iso(dateKey(d))
		if b.marketStart == 0 && b.index.Market[d]&1 != 0 {
			b.marketStart = d
		}
	}
	for i := range b.index.Segments {
		part := &b.index.Segments[i]
		if part.File != filepath.Base(part.File) || filepath.Ext(part.File) != ".bin" {
			return nil, fmt.Errorf("非法历史分段")
		}
		f := historyFile{historySegment: part}
		name := filepath.Join(b.root, part.File)
		if part.Rows < 20000 {
			f.small, err = os.ReadFile(name)
		} else {
			f.file, err = os.Open(name)
		}
		if err != nil {
			return nil, err
		}
		b.files = append(b.files, f)
	}
	b.limits = sync.OnceValue(b.limitRanges)
	openBooks.path, openBooks.stamp, openBooks.size, openBooks.book = path, stat.ModTime(), stat.Size(), b
	return b, nil
}
func (b *historyBook) covered(day string) bool {
	return b != nil && dateID(day) >= b.index.Calendar[0]
}
func (f historyFile) read(block seriesBlock) ([]byte, error) {
	if block.Count <= 0 || block.Count > 256 || block.Offset < 0 || block.Offset+int64(block.Count*recordBytes) > int64(f.Rows)*recordBytes {
		return nil, fmt.Errorf("历史块索引越界")
	}
	n := block.Count * recordBytes
	var buf []byte
	if f.file != nil {
		buf = make([]byte, n)
		if _, err := f.file.ReadAt(buf, block.Offset); err != nil {
			return nil, err
		}
	} else {
		if int64(len(f.small)) < block.Offset+int64(n) {
			return nil, fmt.Errorf("历史块截断")
		}
		buf = f.small[block.Offset : block.Offset+int64(n)]
	}
	if crc32.ChecksumIEEE(buf) != block.CRC {
		return nil, fmt.Errorf("%s 历史块校验失败", f.File)
	}
	return buf, nil
}

// The end is inclusive. A replay passes yesterday here; today's factor is
// obtained separately. No final candle enters the prefix of a forming bar.
func (b *historyBook) points(code string, lo, hi uint32) ([]dailyPoint, error) {
	var out []dailyPoint
	for _, part := range b.files {
		blocks := part.ByCode[code]
		// Segments and their blocks are written in session order.
		first := sort.Search(len(blocks), func(i int) bool { return blocks[i].Last >= lo })
		end := sort.Search(len(blocks), func(i int) bool { return blocks[i].First > hi })
		if first >= end {
			continue
		}
		start := len(out)
		if end-first > 1 {
			out = slices.Grow(out, (end-first)*256)
		}
		for _, q := range blocks[first:end] {
			rows, e := b.block(part, q)
			if e != nil {
				return nil, e
			}
			// Copy the selected range. Callers can merge revisions in place.
			i := sort.Search(len(rows), func(i int) bool { return rows[i].Day >= lo })
			j := sort.Search(len(rows), func(i int) bool { return rows[i].Day > hi })
			if i < j {
				out = append(out, rows[i:j]...)
			}
		}
		if start > 0 && len(out) > start && out[start].Day <= out[start-1].Day {
			slices.SortStableFunc(out, func(a, z dailyPoint) int { return int(a.Day) - int(z.Day) })
			i := 0
			for _, v := range out {
				if i > 0 && out[i-1].Day == v.Day {
					if part.Revision {
						out[i-1].revise(v)
					} else {
						out[i-1].merge(v)
					}
				} else {
					out[i] = v
					i++
				}
			}
			out = out[:i]
		}
	}
	return out, nil
}
func writeAtomicFile(path string, data []byte) error {
	f, e := os.CreateTemp(filepath.Dir(path), "stage-")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	_, e = f.Write(data)
	if e == nil {
		e = f.Sync()
	}
	if err := f.Close(); e == nil {
		e = err
	}
	if e != nil {
		return e
	}
	return os.Rename(f.Name(), path)
}
