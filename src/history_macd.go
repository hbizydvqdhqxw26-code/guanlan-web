package main

import (
	studies "guanlanweb/studies"
	"math"
	"slices"
	"sync"
)

// This cache is exclusively for period 101, qfq. The map key is the
// canonical security. No value refers to a historyBook or a BarBuffer.
var dailyStates sync.Map

type dailyMACD struct {
	mu                       sync.Mutex
	factorVersion, factorDay string
	factor                   []dailyPoint
	root                     string
	segments                 []string
	calendar                 []uint32
	start, through, actual   uint32
	base                     float64
	gap                      int
	length, missing          int
	tail                     []dailyPoint
	lines                    map[studies.MACDParams]*dailyLine
}
type dailyLine struct {
	state studies.MACDState
	last  [][3]float64
	price uint64
	head  [3]float64
	valid bool
}

// Only a segment affecting this symbol through the cutoff can invalidate
// accumulated values. A pure append can extend them with confirmed bars.
func (m *dailyMACD) matches(b *historyBook, code string) bool {
	if m.root != b.root || len(b.files) < len(m.segments) {
		return false
	}
	for i, f := range b.files {
		if i < len(m.segments) {
			if m.segments[i] != f.File {
				return false
			}
		} else if blocks := f.ByCode[code]; len(blocks) > 0 && blocks[0].First <= m.through {
			return false
		}
	}
	n, _ := slices.BinarySearch(b.index.Calendar, m.through+1)
	return slices.Equal(m.calendar, b.index.Calendar[:n])
}
func (m *dailyMACD) evaluate(q *scanInputs, s tableRequest, r *securityRow, code string, start uint32, head scanBar, base float64, mask uint32, gaps historyGaps) (int, int, string, error) {
	b, p := q.book, s.plan
	// Keep enough crossing operands for the next query, not warm-up inputs.
	width := max(16, p.macdBars, len(m.tail))
	reuse := m.lines != nil && m.start == start && m.through <= q.end && math.Float64bits(base) == math.Float64bits(m.base) && m.matches(b, code) && len(m.tail) >= min(width, m.length)
	keys := slices.Clone(p.macd)
	if reuse {
		for k := range m.lines {
			if !slices.Contains(keys, k) && len(keys) < 6 {
				keys = append(keys, k)
			}
		}
	}
	from, action := start, "built"
	if reuse {
		from, action = m.through+1, "reused"
		if m.through < q.end {
			action = "extended"
		}
	}
	var pts []dailyPoint
	var err error
	if from <= q.end {
		pts, err = b.prefix(code, from, q.end, 0)
		if err != nil {
			return 0, 0, "", err
		}
	}
	if gaps != nil {
		for _, pt := range pts {
			gaps.check(code, pt, mask&(1<<histClose|1<<histFactor))
		}
		if reuse {
			for _, pt := range m.tail[max(0, len(m.tail)-p.macdBars):] {
				gaps.check(code, pt, mask&^(1<<histClose|1<<histFactor))
			}
		}
		for _, pt := range pts[max(0, len(pts)-p.macdBars):] {
			gaps.check(code, pt, mask&^(1<<histClose|1<<histFactor))
		}
		if len(gaps) > 0 {
			return 0, 0, "", nil
		}
	}
	if !reuse {
		m.lines = map[studies.MACDParams]*dailyLine{}
		m.length, m.missing, m.actual, m.gap = 0, 0, 0, 0
		m.tail = nil
		m.base, m.start, m.root = base, start, b.root
	}
	adjusted := func(pt dailyPoint) float64 {
		if pt.V[histFactor] > 0 && base > 0 && pt.V[histClose] > 0 {
			return pt.V[histClose] * (pt.V[histFactor] / base)
		}
		return math.NaN()
	}
	var all []dailyPoint
	if !reuse {
		all = pts
	}
	if len(m.lines) > 0 {
		for k := range m.lines {
			if !slices.Contains(keys, k) {
				delete(m.lines, k)
			}
		}
	}
	if reuse && slices.ContainsFunc(keys, func(k studies.MACDParams) bool { return m.lines[k] == nil }) {
		all, err = b.prefix(code, start, q.end, 0)
		if err != nil {
			return 0, 0, "", err
		}
	}
	for _, k := range keys {
		line := m.lines[k]
		input := pts
		if line == nil {
			input = all
			line = &dailyLine{}
			m.lines[k] = line
		}
		if len(input) > 0 {
			line.valid = false
			keep := min(width, len(line.last)+len(input))
			last := make([][3]float64, 0, keep)
			previous := max(0, keep-len(input))
			last = append(last, line.last[len(line.last)-previous:]...)
			for i, pt := range input {
				val := line.state.Step(k, adjusted(pt))
				if i >= len(input)-keep {
					last = append(last, val)
				}
			}
			studies.MACDHistorySteps.Add(int64(len(input)))
			line.last = last
		}
	}
	if !reuse || m.through != q.end || len(m.segments) != len(b.files) {
		for i, pt := range pts {
			if !(pt.V[histFactor] > 0 && base > 0) {
				m.missing++
				if m.gap == 0 {
					m.gap = m.length + i + 1
				}
			}
			m.actual = pt.Day
		}
		if len(pts) > 0 {
			m.tail = slices.Clone(append(m.tail, pts[max(0, len(pts)-width):]...))
			if len(m.tail) > width {
				m.tail = slices.Clone(m.tail[len(m.tail)-width:])
			}
		}
		m.length += len(pts)
		m.through = q.end
		m.segments = m.segments[:0]
		for _, f := range b.files {
			m.segments = append(m.segments, f.File)
		}
		n, _ := slices.BinarySearch(b.index.Calendar, q.end+1)
		m.calendar = b.index.Calendar[:n]
	}
	n := min(len(m.tail), p.macdBars)
	buf := studies.NewBarBuffer(code, n+1)
	for i, pt := range m.tail[len(m.tail)-n:] {
		in := b.bar(pt)
		ratio := math.NaN()
		if base > 0 && pt.V[histFactor] > 0 {
			ratio = pt.V[histFactor] / base
		}
		scaleBar(&in, ratio)
		buf.Put(i, in)
	}
	current := head.input()
	scaleBar(&current, 1)
	buf.Put(n, current)
	view := buf.View(n + 1)
	if m.gap > 0 {
		view.AdjustmentGap = max(1, m.gap-(m.length-n))
	}
	view.IsZT[n], view.IsDT[n] = head.up, head.down
	if p.events {
		err = q.bind(code, view, p.eventBars)
	}
	for _, k := range p.macd {
		l := m.lines[k]
		if !l.valid || l.price != math.Float64bits(current.Close) {
			tmp := l.state
			l.head = tmp.Step(k, current.Close)
			l.price, l.valid = math.Float64bits(current.Close), true
			studies.MACDHeadSteps.Add(1)
		}
		x, y, z := make([]float64, n+1), make([]float64, n+1), make([]float64, n+1)
		for i, a := range l.last[len(l.last)-n:] {
			x[i], y[i], z[i] = a[0], a[1], a[2]
		}
		x[n], y[n], z[n] = l.head[0], l.head[1], l.head[2]
		view.BindMACD(k, x, y, z)
	}
	s.evaluate(r, view, m.missing == 0)
	return m.length + 1, m.missing, action, err
}
