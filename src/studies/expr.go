// Package screener 提供通用的时间序列公式选股引擎与全市场日线面板。
// 任意技术指标与跨日形态（如 MACD 金叉、均线多头、缩量横盘突破）均以白名单序列表达式表达，
// 不硬编码固定指标；同一份编译结果既可用于盘中实时选股，也可用于全历史命中回放。
package screener

import (
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"unicode"
)

// Series 一只股票的按日期升序日线时间序列及当日标量字段。
// 成交量统一以「手」计，缺测值一律用 math.NaN() 表示，绝不填 0。
type Series struct {
	// Only the last observation may be provisional. Window functions can
	// end one bar earlier while scalar and price comparisons stay current.
	CompletedWindows bool
	// One-based first unreliable price for recursive price leaves.
	AdjustmentGap     int
	Code              string
	Name              string
	Dates             []string
	MarketGap         []bool // 全市场日包缺失
	Suspended         []bool // 日包已到，已上市个股当日缺行
	Open              []float64
	High              []float64
	Low               []float64
	Close             []float64
	PrevClose         []float64
	Volume            []float64 // 单位：手
	Amount            []float64 // 单位：元
	Turnover          []float64 // 历史换手率（%）；可选，缺测为 NaN
	FloatMV           []float64 // 历史流通市值（元），使用未复权收盘价
	TotalMV           []float64 // 历史总市值（元），使用未复权收盘价
	rawOpen           []float64 // 复权前原始量价口径，与 Dates 对齐
	rawHigh           []float64
	rawLow            []float64
	rawClose          []float64
	rawPrevClose      []float64
	avgPrice          []float64 // 可选：图表提供的同复权口径成交均价（非空时覆盖推导，缺失处为 NaN）
	avgPriceEstimated []bool
	macd              map[MACDParams]lineSet
	sourceMu          sync.Mutex
	yellow            []bool
	sourceCache       map[string][]float64
	custom            atomic.Pointer[customSeriesCache]
	customBound       sync.Map    // *CompiledCustomIndicator -> *customIndicatorCacheEntry
	customLocals      [][]float64 // 仅用于一次自定义指标求值的私有视图
	// 递推指标使用已加载的因果历史，显示窗口不会重置起点。
	history       *Series
	historyOffset int
	IsST          []bool
	noPriceLimit  []bool
	IsZT          []float64          // 逐日涨停事实：1=涨停，0=未涨停，NaN=未知（按当日未复权价与对应限价判定）
	IsDT          []float64          // 逐日跌停事实：1=跌停，0=未跌停，NaN=未知
	Scalars       map[string]float64 // 当日快照/四池标量（turnover, float_mv, main_net, board_count 等）
	ScalarBounds  map[string]int     // 已确认完整窗口内缺席的有界标量下界（如 unlock_days=180, hot_rank=100）
}

// EvalOutcome 单只标的在目标交易日上的三态判定结果。
type EvalOutcome int

const (
	EvalUnknown EvalOutcome = iota // 数据不足（缺交易日、缺字段、样本不足或无目标日K线）
	EvalMiss                       // 明确未命中
	EvalHit                        // 明确命中
)

// Len 返回序列长度。
func (s *Series) Len() int {
	if s == nil {
		return 0
	}
	return len(s.Close)
}

// Program 编译后的安全白名单表达式 AST。
type Program struct {
	Source       string
	root         node
	minBar       int
	usesSnapshot bool
	customFields []string
}

// RequiredBars 是预热估计，不是递推初始化边界。
func (p *Program) RequiredBars() int {
	if p == nil {
		return 1
	}
	return p.minBar
}

// UsesSnapshot 返回该公式是否引用了仅存于实时快照/四池的字段（如 turnover/main_net/float_mv/board_count）。
// 纯日线公式（OHLCV、pct、涨跌停、ST）返回 false，目标日盘后包到齐后可直接独立求值。
func (p *Program) UsesSnapshot() bool {
	if p == nil {
		return false
	}
	return p.usesSnapshot
}

// Compile 解析并校验一条选股表达式，不支持任意代码或 eval。
func Compile(src string) (*Program, error) {
	return compileExpr(src, nil)
}

// CompileWithCustom validates registered references and binds those definitions
// for inputs without a Series registry, including adjusted study windows.
func CompileWithCustom(src string, specs []CustomIndicatorSpec) (*Program, error) {
	registry, err := compileCustomRegistry(specs)
	if err != nil {
		return nil, err
	}
	return compileExpr(src, registry)
}

func compileExpr(src string, registry customRegistry) (*Program, error) {
	root, err := parseExprInRegistry(src, registry)
	if err != nil {
		return nil, err
	}
	req, err := exprValidator(registry.customBars).validateNode(root)
	if err != nil {
		return nil, err
	}
	program := &Program{Source: strings.TrimSpace(src), root: root, minBar: max(1, req)}
	if len(registry) > 0 {
		program.customFields = registry.expressionFields(program.UsedIdents())
	}
	program.usesSnapshot = program.usesIdent(func(name string) bool { return snapshotOnlyIdents[name] })
	return program, nil
}

func parseExpr(src string) (node, error) {
	return parseExprInRegistry(src, nil)
}

func parseExprInRegistry(src string, registry customRegistry) (node, error) {
	trimmed := strings.TrimSpace(src)
	if trimmed == "" {
		return nil, fmt.Errorf("表达式不能为空")
	}
	tokens, err := tokenize(trimmed)
	if err != nil {
		return nil, err
	}
	p := &parser{tokens: tokens, registry: registry}
	root, err := p.parseOr()
	if err != nil {
		return nil, err
	}
	if p.peek().kind != tokEOF {
		return nil, fmt.Errorf("位置 %d 出现多余内容 %q", p.peek().pos, p.peek().lit)
	}
	return root, nil
}

// EvalSeries 对整条时间序列求值，返回每个交易日是否命中及数据是否已知。
// 实时选股取最后一天，历史命中验证直接扫描整条掩码。
func (p *Program) EvalSeries(s *Series) (matched []bool, known []bool) {
	n := s.Len()
	if p == nil || n == 0 {
		return nil, nil
	}
	val := p.valuesThrough(s, n)
	matched = make([]bool, n)
	known = make([]bool, n)
	for i := 0; i < n; i++ {
		if finite(val[i]) {
			known[i] = true
			matched[i] = val[i] != 0
		}
	}
	return matched, known
}

// EvalLast 仅返回最后一根 K 线的命中结果（仅用于已确认对齐目标日的序列）。
func (p *Program) EvalLast(s *Series) (matched bool, known bool) {
	m, k := p.EvalSeries(s)
	if len(m) == 0 {
		return false, false
	}
	last := len(m) - 1
	return m[last], k[last]
}

// WindowEndingAt 返回以 idx 为终点、最多包含 maxBars 根 K 线的零拷贝子视图。
// maxBars 只限制输出，公式及原式仍从已加载历史的起点递推至 idx。
func (s *Series) WindowEndingAt(idx, maxBars int) *Series {
	if s == nil || idx < 0 || idx >= len(s.Dates) {
		return nil
	}
	end := idx + 1
	start := s.windowStart(end, maxBars)
	sub := s.sliceBars(start, end)
	sub.inheritCustomIndicators(s)
	sub.history, sub.historyOffset = s.historySpan()
	sub.historyOffset += start
	return sub
}

// CausalWindow keeps the original seed even for a narrow presentation window.
func (s *Series) CausalWindow(targetDate string, maxBars int) *Series {
	return s.WindowEndingAt(s.indexAt(targetDate), maxBars)
}

func (s *Series) indexAt(day string) int {
	if s == nil || day == "" || len(s.Dates) != s.Len() {
		return -1
	}
	i, ok := slices.BinarySearch(s.Dates, day)
	if !ok {
		return -1
	}
	return i
}

// Only the legal prefix is reachable during evaluation, even for cumulative
// functions, nested windows, custom bindings and last-bar scalar fields.
func (s *Series) prefix(end int) (*Series, int) {
	base, start := s.historySpan()
	if start+end == base.Len() && s == base {
		return base, 0
	}
	sub := base.sliceBars(0, start+end)
	sub.inheritCustomIndicators(s)
	sub.CompletedWindows = s.CompletedWindows && end == s.Len()
	return sub, start
}

func (p *Program) valuesThrough(s *Series, end int) []float64 {
	view, offset := s.prefix(end)
	return evalNode(p.root, view)[offset:]
}

// EvalValues evaluates a scan in one pass. A missing value remains NaN.
func (p *Program) EvalValues(s *Series) []float64 {
	if p == nil || s.Len() == 0 {
		return nil
	}
	return slices.Clone(p.valuesThrough(s, s.Len()))
}

func (s *Series) sliceBars(start, end int) *Series {
	sub := &Series{
		Code: s.Code,
		Name: s.Name,
	}
	if s.AdjustmentGap > 0 {
		sub.AdjustmentGap = max(1, s.AdjustmentGap-start)
	}
	if s.macd != nil {
		for k, lines := range s.macd {
			sub.BindMACD(k, lines[0][start:end], lines[1][start:end], lines[2][start:end])
		}
	}
	if len(s.Dates) >= end {
		sub.Dates = s.Dates[start:end]
	}
	if len(s.MarketGap) >= end {
		sub.MarketGap = s.MarketGap[start:end]
	}
	if len(s.Suspended) >= end {
		sub.Suspended = s.Suspended[start:end]
	}
	if len(s.Open) >= end {
		sub.Open = s.Open[start:end]
	}
	if len(s.High) >= end {
		sub.High = s.High[start:end]
	}
	if len(s.Low) >= end {
		sub.Low = s.Low[start:end]
	}
	if len(s.Close) >= end {
		sub.Close = s.Close[start:end]
	}
	if len(s.PrevClose) >= end {
		sub.PrevClose = s.PrevClose[start:end]
	}
	if len(s.Volume) >= end {
		sub.Volume = s.Volume[start:end]
	}
	if len(s.Amount) >= end {
		sub.Amount = s.Amount[start:end]
	}
	if len(s.Turnover) >= end {
		sub.Turnover = s.Turnover[start:end]
	}
	if len(s.FloatMV) >= end {
		sub.FloatMV = s.FloatMV[start:end]
	}
	if len(s.TotalMV) >= end {
		sub.TotalMV = s.TotalMV[start:end]
	}
	for _, raw := range []struct {
		dst *[]float64
		src []float64
	}{
		{&sub.rawOpen, s.rawOpen}, {&sub.rawHigh, s.rawHigh}, {&sub.rawLow, s.rawLow},
		{&sub.rawClose, s.rawClose}, {&sub.rawPrevClose, s.rawPrevClose},
	} {
		if len(raw.src) >= end {
			*raw.dst = raw.src[start:end]
		}
	}
	if len(s.avgPrice) >= end {
		sub.avgPrice = s.avgPrice[start:end]
	}
	if len(s.avgPriceEstimated) >= end {
		sub.avgPriceEstimated = s.avgPriceEstimated[start:end]
	}
	if len(s.IsST) >= end {
		sub.IsST = s.IsST[start:end]
	}
	if len(s.noPriceLimit) >= end {
		sub.noPriceLimit = s.noPriceLimit[start:end]
	}
	if len(s.IsZT) >= end {
		sub.IsZT = s.IsZT[start:end]
	}
	if len(s.IsDT) >= end {
		sub.IsDT = s.IsDT[start:end]
	}
	if end == s.Len() {
		sub.CompletedWindows = s.CompletedWindows
		sub.Scalars = s.Scalars
		sub.ScalarBounds = s.ScalarBounds
	}
	return sub
}

func (s *Series) marketGapAt(i int) bool {
	return i >= 0 && i < len(s.MarketGap) && s.MarketGap[i]
}

func (s *Series) suspendedAt(i int) bool {
	return i >= 0 && i < len(s.Suspended) && s.Suspended[i] && !s.marketGapAt(i)
}

// Keep the calendar slots for REF and other calendar-based operations. Extend
// the prefix just enough to supply the requested number of non-suspended slots.
func (s *Series) windowStart(end, maxBars int) int {
	if maxBars <= 0 || maxBars >= end {
		return 0
	}
	if len(s.Suspended) == 0 {
		return end - maxBars
	}
	for i := end - 1; i >= 0; i-- {
		if !s.suspendedAt(i) {
			maxBars--
			if maxBars == 0 {
				return i
			}
		}
	}
	return 0
}

func (s *Series) historySpan() (*Series, int) {
	if s.history != nil {
		return s.history, s.historyOffset
	}
	return s, 0
}

// EvalAtDate 按目标交易日精确求值，返回明确的三态结果（命中 / 未命中 / 数据不足）。
// 若序列中不存在目标交易日的 K 线，一律返回 EvalUnknown，绝不用旧 K 线冒充当日结果；
func (p *Program) EvalAtDate(s *Series, targetDate string) EvalOutcome {
	value, ok := p.EvalValueAtDate(s, targetDate)
	if !ok {
		return EvalUnknown
	}
	if value != 0 {
		return EvalHit
	}
	return EvalMiss
}

// --- Lexer ---

type tokKind int

const (
	tokEOF tokKind = iota
	tokNum
	tokIdent
	tokLParen
	tokRParen
	tokComma
	tokPlus
	tokMinus
	tokStar
	tokSlash
	tokGT
	tokGE
	tokLT
	tokLE
	tokEQ
	tokNE
	tokAnd
	tokOr
	tokNot
)

type token struct {
	kind tokKind
	lit  string
	pos  int
}

func tokenize(src string) ([]token, error) {
	var out []token
	runes := []rune(src)
	i := 0
	for i < len(runes) {
		ch := runes[i]
		if unicode.IsSpace(ch) {
			i++
			continue
		}
		start := i
		switch ch {
		case '(':
			out = append(out, token{tokLParen, "(", start})
			i++
		case ')':
			out = append(out, token{tokRParen, ")", start})
			i++
		case ',':
			out = append(out, token{tokComma, ",", start})
			i++
		case '+':
			out = append(out, token{tokPlus, "+", start})
			i++
		case '-':
			out = append(out, token{tokMinus, "-", start})
			i++
		case '*':
			out = append(out, token{tokStar, "*", start})
			i++
		case '/':
			out = append(out, token{tokSlash, "/", start})
			i++
		case '>':
			if i+1 < len(runes) && runes[i+1] == '=' {
				out = append(out, token{tokGE, ">=", start})
				i += 2
			} else {
				out = append(out, token{tokGT, ">", start})
				i++
			}
		case '<':
			if i+1 < len(runes) && runes[i+1] == '=' {
				out = append(out, token{tokLE, "<=", start})
				i += 2
			} else {
				out = append(out, token{tokLT, "<", start})
				i++
			}
		case '=':
			if i+1 < len(runes) && runes[i+1] == '=' {
				out = append(out, token{tokEQ, "==", start})
				i += 2
			} else {
				out = append(out, token{tokEQ, "=", start})
				i++
			}
		case '!':
			if i+1 < len(runes) && runes[i+1] == '=' {
				out = append(out, token{tokNE, "!=", start})
				i += 2
			} else {
				out = append(out, token{tokNot, "!", start})
				i++
			}
		case '&':
			if i+1 < len(runes) && runes[i+1] == '&' {
				out = append(out, token{tokAnd, "&&", start})
				i += 2
			} else {
				return nil, fmt.Errorf("位置 %d 非法字符 '&'（请使用 and 或 &&）", start)
			}
		case '|':
			if i+1 < len(runes) && runes[i+1] == '|' {
				out = append(out, token{tokOr, "||", start})
				i += 2
			} else {
				return nil, fmt.Errorf("位置 %d 非法字符 '|'（请使用 or 或 ||）", start)
			}
		default:
			if unicode.IsDigit(ch) || ch == '.' {
				hasDot := ch == '.'
				i++
				for i < len(runes) {
					c := runes[i]
					if unicode.IsDigit(c) {
						i++
					} else if c == '.' && !hasDot {
						hasDot = true
						i++
					} else if (c == 'e' || c == 'E') && i+1 < len(runes) {
						i++
						if runes[i] == '+' || runes[i] == '-' {
							i++
						}
					} else {
						break
					}
				}
				out = append(out, token{tokNum, string(runes[start:i]), start})
				continue
			}
			if unicode.IsLetter(ch) || ch == '_' {
				i++
				for i < len(runes) && (unicode.IsLetter(runes[i]) || unicode.IsDigit(runes[i]) || runes[i] == '_' || runes[i] == '.') {
					i++
				}
				lit := string(runes[start:i])
				low := strings.ToLower(lit)
				switch low {
				case "and":
					out = append(out, token{tokAnd, low, start})
				case "or":
					out = append(out, token{tokOr, low, start})
				case "not":
					// 前缀运算符也支持函数写法 not(完整表达式)。
					out = append(out, token{tokNot, low, start})
				default:
					out = append(out, token{tokIdent, low, start})
				}
				continue
			}
			return nil, fmt.Errorf("位置 %d 不支持的字符 %q", start, ch)
		}
	}
	out = append(out, token{tokEOF, "", len(runes)})
	return out, nil
}

// --- AST & Parser ---

type node interface{ isNode() }

type numNode struct{ val float64 }
type identNode struct {
	name   string
	custom *CompiledCustomIndicator
}
type localNode struct{ index, bars int }
type unaryNode struct {
	op   tokKind
	expr node
}
type binaryNode struct {
	op          tokKind
	left, right node
}
type callNode struct {
	name string
	args []node
}

func (numNode) isNode()    {}
func (identNode) isNode()  {}
func (localNode) isNode()  {}
func (unaryNode) isNode()  {}
func (binaryNode) isNode() {}
func (callNode) isNode()   {}

type parser struct {
	tokens   []token
	pos      int
	registry customRegistry
}

func (p *parser) peek() token {
	if p.pos >= len(p.tokens) {
		return token{kind: tokEOF}
	}
	return p.tokens[p.pos]
}

func (p *parser) next() token {
	t := p.peek()
	if p.pos < len(p.tokens) {
		p.pos++
	}
	return t
}

func (p *parser) parseOr() (node, error) {
	left, err := p.parseAnd()
	if err != nil {
		return nil, err
	}
	for p.peek().kind == tokOr {
		op := p.next().kind
		right, err := p.parseAnd()
		if err != nil {
			return nil, err
		}
		left = binaryNode{op: op, left: left, right: right}
	}
	return left, nil
}

func (p *parser) parseAnd() (node, error) {
	left, err := p.parseCmp()
	if err != nil {
		return nil, err
	}
	for p.peek().kind == tokAnd {
		op := p.next().kind
		right, err := p.parseCmp()
		if err != nil {
			return nil, err
		}
		left = binaryNode{op: op, left: left, right: right}
	}
	return left, nil
}

func (p *parser) parseCmp() (node, error) {
	left, err := p.parseAdd()
	if err != nil {
		return nil, err
	}
	for {
		k := p.peek().kind
		if k != tokGT && k != tokGE && k != tokLT && k != tokLE && k != tokEQ && k != tokNE {
			break
		}
		p.next()
		right, err := p.parseAdd()
		if err != nil {
			return nil, err
		}
		left = binaryNode{op: k, left: left, right: right}
	}
	return left, nil
}

func (p *parser) parseAdd() (node, error) {
	left, err := p.parseMul()
	if err != nil {
		return nil, err
	}
	for p.peek().kind == tokPlus || p.peek().kind == tokMinus {
		op := p.next().kind
		right, err := p.parseMul()
		if err != nil {
			return nil, err
		}
		left = binaryNode{op: op, left: left, right: right}
	}
	return left, nil
}

func (p *parser) parseMul() (node, error) {
	left, err := p.parseUnary()
	if err != nil {
		return nil, err
	}
	for p.peek().kind == tokStar || p.peek().kind == tokSlash {
		op := p.next().kind
		right, err := p.parseUnary()
		if err != nil {
			return nil, err
		}
		left = binaryNode{op: op, left: left, right: right}
	}
	return left, nil
}

func (p *parser) parseUnary() (node, error) {
	k := p.peek().kind
	if k == tokMinus || k == tokPlus || k == tokNot {
		p.next()
		sub, err := p.parseUnary()
		if err != nil {
			return nil, err
		}
		return unaryNode{op: k, expr: sub}, nil
	}
	return p.parsePrimary()
}

func (p *parser) parsePrimary() (node, error) {
	t := p.peek()
	switch t.kind {
	case tokNum:
		p.next()
		v, err := strconv.ParseFloat(t.lit, 64)
		if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
			return nil, fmt.Errorf("位置 %d 无效数字 %q", t.pos, t.lit)
		}
		return numNode{val: v}, nil
	case tokIdent:
		p.next()
		if t.lit == "true" {
			return numNode{val: 1}, nil
		}
		if t.lit == "false" {
			return numNode{val: 0}, nil
		}
		if p.peek().kind == tokLParen {
			p.next()
			var args []node
			if p.peek().kind != tokRParen {
				for {
					arg, err := p.parseOr()
					if err != nil {
						return nil, err
					}
					args = append(args, arg)
					if p.peek().kind == tokComma {
						p.next()
						continue
					}
					break
				}
			}
			if p.peek().kind != tokRParen {
				return nil, fmt.Errorf("函数 %s 缺少右括号 ')'", t.lit)
			}
			p.next()
			return callNode{name: t.lit, args: args}, nil
		}
		ident := identNode{name: canonicalExprIdent(t.lit)}
		if len(p.registry) > 0 && strings.HasPrefix(ident.name, "custom.") {
			if id, _, ok := splitCustomReference(ident.name); ok {
				ident.custom = p.registry[id]
			}
		}
		return ident, nil
	case tokLParen:
		p.next()
		inner, err := p.parseOr()
		if err != nil {
			return nil, err
		}
		if p.peek().kind != tokRParen {
			return nil, fmt.Errorf("位置 %d 缺少右括号 ')'", p.peek().pos)
		}
		p.next()
		return inner, nil
	default:
		return nil, fmt.Errorf("位置 %d 意外的符号 %q", t.pos, t.lit)
	}
}

func canonicalExprIdent(name string) string {
	switch name {
	case "vol":
		return "volume"
	case "amo":
		return "amount"
	case "hsl":
		return "turnover"
	default:
		return name
	}
}
