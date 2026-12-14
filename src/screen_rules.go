package main

import (
	"encoding/json"
	"fmt"
	"io"
	"math"
	"regexp"
	"slices"
	"strings"

	studies "guanlanweb/studies"
)

type tableFormula struct {
	Completed         bool `json:"completed,omitempty"`
	window            bool
	ID                string `json:"id"`
	Expr              string `json:"expr"`
	Kind              string `json:"kind"`
	program           *studies.Program
	recursive, prices bool
}
type tableFilter struct {
	All    []tableFilter `json:"all"`
	Any    []tableFilter `json:"any"`
	Field  string        `json:"field"`
	Min    *float64      `json:"min"`
	Max    *float64      `json:"max"`
	Strict bool          `json:"strict"`
	Eq     *bool         `json:"eq"`
}

func decodeScan(raw string, dst any) error {
	if len(raw) > 16384 {
		return fmt.Errorf("条件或公式过长")
	}
	d := json.NewDecoder(strings.NewReader(raw))
	d.DisallowUnknownFields()
	if err := d.Decode(dst); err != nil {
		return fmt.Errorf("条件或公式格式无效：%w", err)
	}
	if d.Decode(new(any)) != io.EOF {
		return fmt.Errorf("条件或公式包含多余内容")
	}
	return nil
}

var formulaID = regexp.MustCompile(`^fx[1-9][0-9]?$`)

func (s *tableRequest) parseRules(formulas, where string) error {
	s.deps = map[string]bool{}
	if formulas != "" {
		if err := decodeScan(formulas, &s.formulas); err != nil {
			return err
		}
		if len(s.formulas) > 12 {
			return fmt.Errorf("一次最多使用 12 个公式")
		}
		seen := map[string]bool{}
		for i := range s.formulas {
			f := &s.formulas[i]
			if !formulaID.MatchString(f.ID) || seen[f.ID] || len(f.Expr) > 1000 || f.Kind != "number" && f.Kind != "bool" {
				return fmt.Errorf("公式标识、类型或长度无效 %q", f.ID)
			}
			seen[f.ID] = true
			var p *studies.Program
			var err error
			if strings.Contains(strings.ToLower(f.Expr), "custom.") {
				specs := s.frozen
				var e error
				if specs == nil {
					specs, e = customLibrary()
				}
				if e != nil {
					return e
				}
				p, err = studies.CompileWithCustom(f.Expr, specs)
				s.custom = true
			} else {
				p, err = studies.Compile(f.Expr)
			}
			if err != nil {
				return fmt.Errorf("%s：%w", f.ID, err)
			}
			f.program = p
		}
	}
	if where != "" {
		if err := decodeScan(where, &s.where); err != nil {
			return err
		}
		if s.where == nil {
			return fmt.Errorf("条件不能为空")
		}
		return s.where.validate(s, 0)
	}
	return nil
}

func (s tableRequest) formula(id string) string {
	for _, f := range s.formulas {
		if f.ID == id {
			return f.Kind
		}
	}
	return ""
}
func (s tableRequest) allows(id string) bool {
	return slices.Contains(tableFields, id) || slices.Contains(scanFields, id) || s.formula(id) != ""
}
func (s tableRequest) numeric(id string) bool { return tableNumber(id) || s.formula(id) == "number" }
func (s tableRequest) boolean(id string) bool { return tableBool(id) || s.formula(id) == "bool" }

func (f tableFilter) validate(s *tableRequest, depth int) error {
	if depth > 6 {
		return fmt.Errorf("条件分组过深")
	}
	if f.Strict && (f.Eq != nil || f.Min == nil && f.Max == nil) {
		return fmt.Errorf("严格比较需要数值边界")
	}
	if f.All != nil || f.Any != nil {
		if f.Field != "" || f.Eq != nil || f.Min != nil || f.Max != nil || f.All != nil && f.Any != nil || len(f.All)+len(f.Any) == 0 {
			return fmt.Errorf("条件组须选择全部或任一")
		}
		for _, group := range [][]tableFilter{f.Any, f.All} {
			for _, child := range group {
				if err := child.validate(s, depth+1); err != nil {
					return err
				}
			}
		}
		return nil
	}
	if f.Eq != nil {
		if f.Min != nil || f.Max != nil || !s.boolean(f.Field) {
			return fmt.Errorf("%s 不是布尔条件", f.Field)
		}
	} else if !s.numeric(f.Field) || f.Min == nil && f.Max == nil || f.Min != nil && f.Max != nil && *f.Min > *f.Max {
		return fmt.Errorf("%s 数值范围无效", f.Field)
	}
	s.deps[f.Field] = true
	return nil
}

func (f tableFilter) test(v any) studies.EvalOutcome {
	if v == nil {
		return studies.EvalUnknown
	}
	if f.Strict && (f.Min != nil && v == *f.Min || f.Max != nil && v == *f.Max) {
		return studies.EvalMiss
	}
	if f.Eq != nil && v != *f.Eq || f.Min != nil && v.(float64) < *f.Min || f.Max != nil && v.(float64) > *f.Max {
		return studies.EvalMiss
	}
	return studies.EvalHit
}

// Retain the actual predicate input (which may differ from the last displayed price).
// Only an explicit explanation needs to walk past a decisive AND/OR child.
func (f tableFilter) evaluate(r *securityRow, proof *[][]any) studies.EvalOutcome {
	if f.Field != "" {
		v := r.value(f.Field)
		state := f.test(v)
		if proof != nil {
			label := "未知"
			if state == studies.EvalHit {
				label = "满足"
			} else if state == studies.EvalMiss {
				label = "不满足"
			}
			*proof = append(*proof, []any{f.Field, label, v})
		}
		return state
	}
	children, done, result := f.All, studies.EvalMiss, studies.EvalHit
	if f.Any != nil {
		children, done, result = f.Any, studies.EvalHit, studies.EvalMiss
	}
	for _, child := range children {
		switch child.evaluate(r, proof) {
		case done:
			if proof == nil {
				return done
			}
			result = done
		case studies.EvalUnknown:
			if result != done {
				result = studies.EvalUnknown
			}
		}
	}
	return result
}

type scanPlan struct {
	forming, windows                      bool
	macd                                  []studies.MACDParams
	macdBars                              int
	columns                               uint32
	bars, eventBars                       int
	full, prices, events, metrics, streak bool
	finiteBars, finiteEvents              int
	scalars                               map[string]bool
}

func snapshotField(id string) bool {
	switch id {
	case "open", "high", "low", "volume", "amount", "vwap", "amplitude", "is_zt", "is_dt":
		return false
	}
	return studies.DailyWindow(id) == 0 && (tableNumber(id) || tableBool(id))
}

func (s *tableRequest) prepare() error {
	p := &s.plan
	p.scalars = map[string]bool{}
	fast := true
	for i := range s.formulas {
		f := &s.formulas[i]
		if !s.needs(f.ID) {
			continue
		}
		full, prices, events, err := f.program.DailyInputs(snapshotField, p.column)
		f.window = f.program.HasWindows()
		p.windows = p.windows || f.window
		if f.Completed && !f.window {
			return fmt.Errorf("仅已完成日柱需使用 exist、every、count 或 barslast")
		}
		p.eventBars = max(p.eventBars, events)
		if !full {
			p.finiteBars = max(p.finiteBars, f.program.RequiredBars())
			p.finiteEvents = max(p.finiteEvents, events)
		}
		if err != nil {
			return err
		}
		f.recursive, f.prices = full, prices
		if full {
			keys, n := f.program.MACDTail()
			if len(keys) == 0 {
				fast = false
			}
			for _, key := range keys {
				if !slices.Contains(p.macd, key) {
					p.macd = append(p.macd, key)
				}
			}
			p.macdBars = max(p.macdBars, n)
		}
		p.full, p.prices = p.full || full, p.prices || prices
		p.bars = max(p.bars, f.program.RequiredBars())
		for _, id := range f.program.UsedIdents() {
			if strings.HasPrefix(id, "custom.") {
				continue
			}
			switch id {
			case "o", "c", "l", "h", "v", "close", "pct", "prev_close":
			default:
				if !tableNumber(id) && !tableBool(id) && !studies.SourceField(id) {
					return fmt.Errorf("当前证券表没有 %s 的真实输入", id)
				}
				if strings.HasPrefix(id, "fish_") && f.program.UsesShareCapital() {
					return fmt.Errorf("%s 缺少历史换手输入", id)
				}
				s.deps[id] = true
				if snapshotField(id) {
					p.scalars[id] = true
				}
			}
		}
	}
	for _, id := range scanFields {
		if n := studies.DailyWindow(id); n > 0 && s.needs(id) {
			p.metrics = true
			p.column(id)
			if strings.HasPrefix(id, "zt_count_") {
				p.eventBars = max(p.eventBars, n)
				p.finiteEvents = max(p.finiteEvents, n)
			}
			p.bars = max(p.bars, n)
			p.finiteBars = max(p.finiteBars, n)
			if !strings.HasPrefix(id, "vol_ratio_") && !strings.HasPrefix(id, "zt_count_") {
				p.prices = true
			}
		}
	}
	p.events = p.eventBars > 0
	p.streak = s.needs("consec_up")
	p.macdBars = max(p.macdBars, p.finiteBars)
	if !fast || p.streak || p.macdBars > 512 || len(p.macd) > 6 {
		p.macd = nil
	}
	if p.bars > 5500 {
		return fmt.Errorf("窗口超过图表可用日线范围")
	}
	if s.needs("seal_mv_ratio") {
		s.deps["float_mv"] = true
	}
	return nil
}

func scalar(v any) float64 {
	switch n := v.(type) {
	case bool:
		return float64(boolInt(n))
	case float64:
		return n
	}
	return math.NaN()
}

func (s tableRequest) evaluate(r *securityRow, series *studies.Series, complete bool) {
	s.evaluateInputs(r, series, complete, true)
}
func (s tableRequest) evaluateInputs(r *securityRow, series *studies.Series, adjusted, covered bool) {
	last := series.Len() - 1
	if !adjusted && series.AdjustmentGap == 0 {
		for i, x := range series.Close[:last] {
			if !finite(x) {
				series.AdjustmentGap = i + 1
				break
			}
		}
	}
	if s.plan.metrics {
		d := studies.ComputeDerivedMetricsFor(series, last, true, false)
		for key, v := range map[string]*float64{
			"pct_5d": d.Pct5D, "pct_10d": d.Pct10D, "pct_20d": d.Pct20D, "pct_60d": d.Pct60D, "pct_120d": d.Pct120D, "pct_250d": d.Pct250D,
			"drawdown_20d": d.Drawdown20D, "drawdown_60d": d.Drawdown60D, "pos_60d": d.Pos60D,
			"vol_ratio_5d": d.VolRatio5D, "vol_ratio_20d": d.VolRatio20D, "bias_20": d.Bias20, "atr14_pct": d.ATR14Pct,
		} {
			if s.needs(key) {
				r.extra[key] = optionalCell(v)
			}
		}
		for key, v := range map[string]*int{"consec_up": d.ConsecUp, "zt_count_10d": d.ZTCount10D, "zt_count_20d": d.ZTCount20D} {
			if v != nil && s.needs(key) {
				r.extra[key] = float64(*v)
			}
		}
	}
	series.Scalars = map[string]float64{}
	for id := range s.plan.scalars {
		series.Scalars[id] = scalar(r.value(id))
	}
	windows := map[int]*studies.Series{}
	for _, f := range s.formulas {
		if !s.needs(f.ID) {
			continue
		}
		if f.recursive && !covered {
			continue
		}
		input := series
		forming := s.plan.forming || r.stamp != ""
		exclude := f.window && (r.suspended == true || f.Completed && forming)
		if !f.recursive {
			n := f.program.RequiredBars() + boolInt(exclude)
			if windows[n] == nil {
				windows[n] = series.FiniteWindow(n)
			}
			input = windows[n]
		}
		input.CompletedWindows = exclude
		if f.window {
			proof, _ := r.extra["_signals"].(obj)
			if proof == nil {
				proof = obj{}
				r.extra["_signals"] = proof
			}
			proof[f.ID] = f.program.Signals(input, forming)
		}
		if f.Kind == "bool" {
			if hit, known := f.program.EvalLast(input); known {
				r.extra[f.ID] = hit
			}
		} else if values := f.program.EvalValues(input); len(values) > 0 {
			r.extra[f.ID] = lineNumber(values[len(values)-1])
		}
	}
}
