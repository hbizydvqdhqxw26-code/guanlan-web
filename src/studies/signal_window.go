package screener

import "math"

func (c callNode) window() bool {
	switch c.name {
	case "exist", "count", "every", "barslast":
		return true
	}
	return false
}

func shiftWindow(out []float64) {
	if n := len(out); n > 1 {
		out[n-1] = out[n-2]
	} else if n == 1 {
		out[0] = math.NaN()
	}
}

// count itself remains exact. For a monotone comparison, both ends of
// the feasible interval must agree. A short prefix has unknown slots too.
func (x binaryNode) compare(s *Series, l, r []float64) []float64 {
	out := evalBinary(x.op, l, r)
	switch x.op {
	case tokGE, tokGT, tokLE, tokLT:
	default:
		return out
	}
	c, ok := x.left.(callNode)
	rhs := r
	op := x.op
	if !ok || c.name != "count" {
		c, ok = x.right.(callNode)
		if !ok || c.name != "count" {
			return out
		}
		rhs = l
		op = map[tokKind]tokKind{tokGE: tokLE, tokLE: tokGE, tokGT: tokLT, tokLT: tokGT}[op]
	}
	k := int(c.args[1].(numNode).val)
	if k == 0 {
		return out
	}
	values := evalNode(c.args[0], s)
	hit, unknown := 0, k
	change := func(v float64, d int) {
		if finite(v) {
			unknown -= d
			if v != 0 {
				hit += d
			}
		}
	}
	test := func(a, b float64) bool {
		switch op {
		case tokGE:
			return a >= b
		case tokGT:
			return a > b
		case tokLE:
			return a <= b
		default:
			return a < b
		}
	}
	for i, v := range values {
		if !(s.CompletedWindows && i == len(values)-1) {
			change(v, 1)
			if i >= k {
				change(values[i-k], -1)
			}
		}
		if !finite(rhs[i]) {
			continue
		}
		a, z := test(float64(hit), rhs[i]), test(float64(hit+unknown), rhs[i])
		if a == z {
			out[i] = boolNum(a)
		} else {
			out[i] = math.NaN()
		}
	}
	return out
}

// Window operands are taken from the same bound AST as the predicate,
// including custom outputs. Do not parse display labels or formula text.
type SignalWindow struct {
	Comparisons   []SignalComparison `json:"comparisons,omitempty"`
	Function      string             `json:"function"`
	Start         string             `json:"start"`
	End           string             `json:"end"`
	Dates         []string           `json:"dates"`
	Count         int                `json:"count"`
	Complete      bool               `json:"complete"`
	Latest        string             `json:"latest,omitempty"`
	LatestCertain bool               `json:"latestCertain"`
	Distance      *int               `json:"distance,omitempty"`
	Forming       bool               `json:"forming"`
}

func (p *Program) windows(visit func(callNode, int)) {
	var walk func(node, int)
	walk = func(n node, offset int) {
		switch v := n.(type) {
		case unaryNode:
			walk(v.expr, offset)
		case binaryNode:
			walk(v.left, offset)
			walk(v.right, offset)
		case callNode:
			if v.window() {
				visit(v, offset)
				return
			}
			if v.name == "ref" || v.name == "lag" {
				if a, ok := v.args[1].(numNode); ok {
					offset += int(a.val)
				}
			}
			for _, a := range v.args {
				walk(a, offset)
			}
		}
	}
	walk(p.root, 0)
}
func (p *Program) HasWindows() bool {
	found := false
	p.windows(func(callNode, int) { found = true })
	return found
}
func (p *Program) Signals(s *Series, forming bool) (out []SignalWindow) {
	p.windows(func(c callNode, offset int) {
		end := s.Len() - offset
		if offset == 0 && s.CompletedWindows {
			end--
		}
		w := SignalWindow{Function: c.name, Dates: []string{}}
		if end > 0 {
			width := 0
			if c.name != "barslast" {
				width = int(c.args[1].(numNode).val)
			}
			start := 0
			if width > 0 {
				start = max(0, end-width)
			}
			w.Start, w.End = s.Dates[start], s.Dates[end-1]
			w.Complete = end >= width
			values := evalNode(c.args[0], s)
			for i := start; i < end; i++ {
				if !finite(values[i]) {
					w.LatestCertain = false
					w.Complete = false
					continue
				}
				if values[i] == 0 {
					continue
				}
				w.Latest = s.Dates[i]
				w.LatestCertain = true
				w.Dates = append(w.Dates, w.Latest)
				w.Count++
				distance := end + offset - 1 - i
				w.Distance = &distance
				w.Forming = forming && i == s.Len()-1
			}
		}
		out = append(out, w)
	})
	if len(out) > 0 {
		out[0].Comparisons = p.comparisons(s)
	}
	return
}
func (p *Program) SignalLines(s *Series) (out [][]float64) {
	p.windows(func(c callNode, _ int) {
		vals := evalNode(c.args[0], s)
		line := nanSlice(len(vals))
		for i, v := range vals {
			if finite(v) {
				line[i] = boolNum(v != 0)
			}
		}
		out = append(out, line)
	})
	return
}

// Only the window operations read series values. This is deliberately
// conservative for outer functions whose own clocks can move intraday.
func (p *Program) WindowOnly() bool {
	var inside func(node) bool
	inside = func(n node) bool {
		switch v := n.(type) {
		case numNode:
			return true
		case unaryNode:
			return inside(v.expr)
		case binaryNode:
			return inside(v.left) && inside(v.right)
		case callNode:
			return v.window()
		}
		return false
	}
	return p.HasWindows() && inside(p.root)
}

// For a mixed expression also retain the actual comparison operands,
// in formula order, even when the three-valued result is unknown.
type SignalComparison struct {
	Left  *float64 `json:"left"`
	Op    string   `json:"op"`
	Right *float64 `json:"right"`
	Hit   *bool    `json:"hit"`
}

func (p *Program) comparisons(s *Series) (out []SignalComparison) {
	if s.Len() == 0 {
		return
	}
	last := func(v []float64) *float64 {
		if len(v) == 0 || !finite(v[len(v)-1]) {
			return nil
		}
		x := v[len(v)-1]
		return &x
	}
	var visit func(node)
	visit = func(n node) {
		x, ok := n.(binaryNode)
		if !ok {
			return
		}
		if x.op == tokAnd || x.op == tokOr {
			visit(x.left)
			visit(x.right)
			return
		}
		op := map[tokKind]string{tokGE: ">=", tokLE: "<=", tokLT: "<", tokGT: ">", tokEQ: "=", tokNE: "!="}[x.op]
		if op == "" {
			return
		}
		a, b := evalNode(x.left, s), evalNode(x.right, s)
		c := SignalComparison{Left: last(a), Op: op, Right: last(b)}
		if v := last(x.compare(s, a, b)); v != nil {
			hit := *v != 0
			c.Hit = &hit
		}
		out = append(out, c)
	}
	visit(p.root)
	return
}
