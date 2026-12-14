package screener

import (
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"unicode"
)

type CustomIndicatorVar struct {
	Key        string `json:"key"`
	Expression string `json:"expression"`
}

type CondColorRule struct {
	Condition string `json:"condition"`
	Color     string `json:"color"`
	Legend    string `json:"legend"`
}

type CustomIndicatorOutput struct {
	Key        string          `json:"key"`
	Label      string          `json:"label"`
	Expression string          `json:"expression"`
	Type       string          `json:"type"`
	Color      string          `json:"color,omitempty"`
	Rules      []CondColorRule `json:"rules,omitempty"`
}

type CustomIndicatorSpec struct {
	ID         string                  `json:"id"`
	Name       string                  `json:"name"`
	Abbr       string                  `json:"abbr"`
	Kind       string                  `json:"kind"`
	Vars       []CustomIndicatorVar    `json:"vars,omitempty"`
	Outputs    []CustomIndicatorOutput `json:"outputs"`
	Glossary   TermGlossary            `json:"glossary"`
	RawFormula string                  `json:"rawFormula,omitempty"`
	CreatedAt  string                  `json:"createdAt,omitempty"`
	UpdatedAt  string                  `json:"updatedAt,omitempty"`
}

type CustomIndicatorValidation struct {
	Valid      bool     `json:"valid"`
	Errors     []string `json:"errors,omitempty"`
	Warnings   []string `json:"warnings,omitempty"`
	MinBars    int      `json:"minBars"`
	References []string `json:"references,omitempty"`
}

type CustomIndicatorSeriesResult struct {
	Key    string     `json:"key"`
	Label  string     `json:"label"`
	Type   string     `json:"type"`
	Color  string     `json:"color,omitempty"`
	Values []*float64 `json:"values"`
	Colors []string   `json:"colors,omitempty"`
}

type EvalCustomIndicatorResult struct {
	ID       string                        `json:"id"`
	Name     string                        `json:"name"`
	Abbr     string                        `json:"abbr"`
	Kind     string                        `json:"kind"`
	Series   []CustomIndicatorSeriesResult `json:"series"`
	MinBars  int                           `json:"minBars"`
	Errors   []string                      `json:"errors,omitempty"`
	Warnings []string                      `json:"warnings,omitempty"`
}

type FormulaParseResult struct {
	Spec     CustomIndicatorSpec `json:"spec"`
	Errors   []string            `json:"errors,omitempty"`
	Warnings []string            `json:"warnings,omitempty"`
}

type compiledColorRule struct {
	condition node
	color     string
}

type compiledCustomOutput struct {
	key, label, kind, color string
	slot                    int
	rules                   []compiledColorRule
	fields                  []string
}

type customStep struct {
	slot int
	expr node
}

// CompiledCustomIndicator is immutable. Evaluation only mutates a stock's private working view.
type CompiledCustomIndicator struct {
	id, name, abbr, kind string
	glossary             TermGlossary
	minBars              int
	steps                []customStep
	outputs              []compiledCustomOutput
	outputByKey          map[string]compiledCustomOutput
}

var (
	customIDPattern  = regexp.MustCompile(`^[a-z][a-z0-9_]{0,39}$`)
	customKeyPattern = regexp.MustCompile(`^[a-z_][a-z0-9_]*$`)
)

func validCustomKey(key string) bool {
	switch key {
	case "and", "or", "not", "true", "false", tdxMissingIdent:
		return false
	default:
		return customKeyPattern.MatchString(key)
	}
}

func validCustomColor(color string) bool {
	switch color {
	case "", "up", "down", "accent", "warn", "cyan", "muted":
		return true
	default:
		return false
	}
}

func customColor(color string) string {
	if color == "" {
		return "accent"
	}
	return color
}

func validCustomOutputType(kind string) bool {
	switch kind {
	case "line", "histogram", "cond_bar", "hline", "marker", "none":
		return true
	default:
		return false
	}
}

// ValidateCustomIndicator applies the same checks as compilation.
func ValidateCustomIndicator(spec CustomIndicatorSpec) CustomIndicatorValidation {
	_, validation := buildCustomIndicator(spec)
	return validation
}

// CompileCustomIndicator builds the dependency order once for reuse across stocks.
func CompileCustomIndicator(spec CustomIndicatorSpec) (*CompiledCustomIndicator, error) {
	compiled, validation := buildCustomIndicator(spec)
	if !validation.Valid {
		return nil, fmt.Errorf("自定义指标 %q：%s", spec.ID, strings.Join(validation.Errors, "；"))
	}
	return compiled, nil
}

func buildCustomIndicator(spec CustomIndicatorSpec) (*CompiledCustomIndicator, CustomIndicatorValidation) {
	glossary := cloneTermGlossary(spec.Glossary)
	if strings.TrimSpace(glossary.Origin) == "" {
		glossary.Origin = GlossaryOriginCustom
	}
	b := customCompiler{
		compiled: &CompiledCustomIndicator{
			id: spec.ID, name: strings.TrimSpace(spec.Name), abbr: strings.TrimSpace(spec.Abbr),
			kind: spec.Kind, glossary: glossary, outputByKey: make(map[string]compiledCustomOutput),
		},
		validation: CustomIndicatorValidation{MinBars: 1},
		vars:       make(map[string]node, len(spec.Vars)),
		varSlots:   make(map[string]int, len(spec.Vars)),
		outputs:    make(map[string]*customOutputBinding, len(spec.Outputs)),
		locals:     make(map[int]node),
	}
	if !customIDPattern.MatchString(spec.ID) {
		b.addError("ID %q 必须以小写字母开头，最多 40 个字母、数字或下划线", spec.ID)
	}
	if b.compiled.name == "" || b.compiled.abbr == "" {
		b.addError("Name 和 Abbr 均须填写")
	}
	if spec.Kind != "overlay" && spec.Kind != "pane" {
		b.addError("Kind %q 仅支持 overlay 或 pane", spec.Kind)
	}
	if strings.TrimSpace(b.compiled.glossary.Summary) == "" {
		b.addError("Glossary.Summary 不能为空")
	}
	b.compileDefinitions(spec)
	b.compiled.minBars = b.validation.MinBars
	b.validation.Valid = len(b.validation.Errors) == 0
	return b.compiled, b.validation
}

type customOutputBinding struct {
	spec    CustomIndicatorOutput
	slot    int
	ast     node
	started bool
}

type customCompiler struct {
	compiled   *CompiledCustomIndicator
	validation CustomIndicatorValidation
	vars       map[string]node
	varSlots   map[string]int
	outputs    map[string]*customOutputBinding
	locals     map[int]node
}

func (b *customCompiler) addError(format string, args ...any) {
	b.validation.Errors = append(b.validation.Errors, fmt.Sprintf(format, args...))
}

func customLocalKey(key string) string {
	return canonicalExprIdent(strings.ToLower(strings.TrimSpace(key)))
}

func (b *customCompiler) compileDefinitions(spec CustomIndicatorSpec) {
	for i, v := range spec.Vars {
		key := customLocalKey(v.Key)
		_, duplicate := b.varSlots[key]
		if !validCustomKey(key) || duplicate {
			b.addError("变量 %q 的 key 无效或重复", v.Key)
			continue
		}
		b.varSlots[key] = i
	}
	var outputKeys []string
	for i, o := range spec.Outputs {
		key := strings.ToLower(strings.TrimSpace(o.Key))
		local := customLocalKey(key)
		_, varDuplicate := b.varSlots[local]
		if !validCustomKey(key) || b.outputs[local] != nil || varDuplicate {
			b.addError("输出 %q 的 key 无效或重复", o.Key)
			continue
		}
		o.Key = key
		b.outputs[local] = &customOutputBinding{spec: o, slot: len(spec.Vars) + i}
		outputKeys = append(outputKeys, local)
	}
	for i, v := range spec.Vars {
		key := customLocalKey(v.Key)
		if slot, ok := b.varSlots[key]; !ok || slot != i {
			continue
		}
		ast, bars := b.compileExpression(v.Expression, "变量 "+v.Key, false)
		if ast != nil {
			b.vars[key] = b.addStep(i, ast, bars)
		}
	}
	for _, key := range outputKeys {
		entry := b.outputs[key]
		b.compileOutput(key, entry)
		output := compiledCustomOutput{
			key: entry.spec.Key, label: entry.spec.Label, kind: entry.spec.Type,
			color: customColor(entry.spec.Color), slot: entry.slot, fields: b.outputFields(entry.ast),
		}
		for i, rule := range entry.spec.Rules {
			location := fmt.Sprintf("输出 %s 第 %d 条条件", output.key, i+1)
			if !validCustomColor(rule.Color) {
				b.addError("%s 使用非法语义色 %q", location, rule.Color)
			}
			ast, _ := b.compileExpression(rule.Condition, location, true)
			output.rules = append(output.rules, compiledColorRule{condition: ast, color: customColor(rule.Color)})
		}
		b.compiled.outputs = append(b.compiled.outputs, output)
		b.compiled.outputByKey[output.key] = output
		if output.kind != "none" && validCustomOutputType(output.kind) {
			b.validation.References = append(b.validation.References, "custom."+spec.ID+"."+output.key)
		}
	}
	if len(b.validation.References) == 0 {
		b.addError("至少需要一条非 none 输出")
	}
}

func (b *customCompiler) compileOutput(key string, entry *customOutputBinding) node {
	if entry.ast != nil {
		return entry.ast
	}
	if entry.started {
		return nil
	}
	entry.started = true
	o := entry.spec
	if !validCustomOutputType(o.Type) {
		b.addError("输出 %q 的类型 %q 无效", o.Key, o.Type)
	}
	if !validCustomColor(o.Color) {
		b.addError("输出 %q 使用非法语义色 %q", o.Key, o.Color)
	}
	if o.Type == "cond_bar" && len(o.Rules) == 0 {
		b.addError("输出 %q 至少需要一条颜色规则", o.Key)
	}
	ast, bars := b.compileExpression(o.Expression, "输出 "+key, true)
	if ast != nil {
		entry.ast = b.addStep(entry.slot, ast, bars)
	}
	return entry.ast
}

func (b *customCompiler) addStep(slot int, ast node, bars int) node {
	b.compiled.steps = append(b.compiled.steps, customStep{slot: slot, expr: ast})
	b.locals[slot] = ast
	if value, ok := ast.(numNode); ok {
		return value
	}
	return localNode{index: slot, bars: bars}
}

func (b *customCompiler) compileExpression(src, location string, allowOutputs bool) (node, int) {
	ast, err := parseExpr(src)
	if err == nil {
		ast, err = bindCustomLocals(ast, func(name string) (node, error) {
			if value := b.vars[name]; value != nil {
				return value, nil
			}
			if _, declared := b.varSlots[name]; declared {
				return nil, fmt.Errorf("变量 %q 自引用、前向引用或定义无效", name)
			}
			if entry := b.outputs[name]; entry != nil && !allowedIdents[name] {
				if !allowOutputs {
					return nil, fmt.Errorf("变量不能引用输出 %q", name)
				}
				if value := b.compileOutput(name, entry); value != nil {
					return value, nil
				}
				return nil, fmt.Errorf("输出 %q 存在循环引用或定义无效", entry.spec.Key)
			}
			return identNode{name: name}, nil
		})
	}
	if err == nil {
		validator := exprValidator(func(name string) (int, error) {
			return 0, fmt.Errorf("指标定义内请直接使用局部 key，不能引用 %q", name)
		})
		var bars int
		bars, err = validator.validateNode(ast)
		if err == nil {
			b.validation.MinBars = max(b.validation.MinBars, bars)
			return ast, bars
		}
	}
	b.addError("%s：%v", location, err)
	return nil, 0
}

// Screening reads the numeric output. Style rules and unrelated outputs cannot
// introduce snapshot dependencies for that reference.
func (b *customCompiler) outputFields(output node) []string {
	visited := make(map[int]bool)
	fields := make(map[string]struct{})
	var walk func(node)
	walk = func(n node) {
		switch x := n.(type) {
		case identNode:
			if x.name != tdxMissingIdent {
				fields[x.name] = struct{}{}
			}
		case localNode:
			if !visited[x.index] {
				visited[x.index] = true
				walk(b.locals[x.index])
			}
		case unaryNode:
			walk(x.expr)
		case binaryNode:
			walk(x.left)
			walk(x.right)
		case callNode:
			for _, arg := range x.args {
				walk(arg)
			}
		}
	}
	walk(output)
	result := make([]string, 0, len(fields))
	for field := range fields {
		result = append(result, field)
	}
	sort.Strings(result)
	return result
}

// Fold number-valued bindings once so named periods use the same static window checks as literals.
func bindCustomLocals(n node, bind func(string) (node, error)) (node, error) {
	switch x := n.(type) {
	case identNode:
		return bind(x.name)
	case unaryNode:
		value, err := bindCustomLocals(x.expr, bind)
		x.expr = value
		if number, ok := value.(numNode); ok {
			switch x.op {
			case tokMinus:
				return numNode{val: -number.val}, err
			case tokPlus:
				return number, err
			case tokNot:
				return numNode{val: boolNum(number.val == 0)}, err
			}
		}
		return x, err
	case binaryNode:
		left, err := bindCustomLocals(x.left, bind)
		if err != nil {
			return nil, err
		}
		right, err := bindCustomLocals(x.right, bind)
		x.left, x.right = left, right
		l, lOK := left.(numNode)
		r, rOK := right.(numNode)
		if lOK && rOK {
			if value := evalBinary(x.op, []float64{l.val}, []float64{r.val})[0]; finite(value) {
				return numNode{val: value}, nil
			}
		}
		return x, err
	case callNode:
		for i, arg := range x.args {
			resolved, err := bindCustomLocals(arg, bind)
			if err != nil {
				return nil, err
			}
			x.args[i] = resolved
		}
		return x, nil
	default:
		return n, nil
	}
}

type customRegistry map[string]*CompiledCustomIndicator

func compileCustomRegistry(specs []CustomIndicatorSpec) (customRegistry, error) {
	registry := make(customRegistry, len(specs))
	for _, spec := range specs {
		if registry[spec.ID] != nil {
			return nil, fmt.Errorf("自定义指标 ID %q 重复", spec.ID)
		}
		compiled, err := CompileCustomIndicator(spec)
		if err != nil {
			return nil, err
		}
		registry[spec.ID] = compiled
	}
	return registry, nil
}

func splitCustomReference(name string) (id, key string, ok bool) {
	tail, prefix := strings.CutPrefix(name, "custom.")
	id, key, dot := strings.Cut(tail, ".")
	return id, key, prefix && dot && customIDPattern.MatchString(id) && validCustomKey(key)
}

func (r customRegistry) customBars(name string) (int, error) {
	id, key, ok := splitCustomReference(name)
	if !ok {
		return 0, fmt.Errorf("自定义指标引用 %q 无效，应使用 custom.<id>.<out>", name)
	}
	if r == nil {
		return 1, nil // Syntax-only compilation. The caller has supplied no registry.
	}
	c := r[id]
	if c == nil {
		return 0, fmt.Errorf("自定义指标 %q 未登记（引用 %s）", id, name)
	}
	output, ok := c.outputByKey[key]
	if !ok || output.kind == "none" {
		return 0, fmt.Errorf("自定义指标引用 %q 的输出不存在或为隐藏输出（none）", name)
	}
	return c.minBars, nil
}

func (r customRegistry) expressionFields(idents []string) []string {
	var fields []string
	for _, name := range idents {
		id, key, ok := splitCustomReference(name)
		if ok && r[id] != nil {
			fields = append(fields, r[id].outputByKey[key].fields...)
		}
	}
	return fields
}

type customIndicatorCacheEntry struct {
	once   sync.Once
	values [][]float64
}

func (c *CompiledCustomIndicator) evaluate(s *Series) {
	for _, step := range c.steps {
		s.customLocals[step.slot] = evalNode(step.expr, s)
	}
}

func (c *CompiledCustomIndicator) evaluationView(s *Series, end int) *Series {
	view := s.sliceBars(0, end)
	for _, column := range []struct {
		dst *[]float64
		src []float64
	}{
		{&view.Close, s.Close}, {&view.Open, s.Open}, {&view.High, s.High}, {&view.Low, s.Low},
		{&view.PrevClose, s.PrevClose}, {&view.Volume, s.Volume}, {&view.Amount, s.Amount},
		{&view.Turnover, s.Turnover}, {&view.FloatMV, s.FloatMV}, {&view.TotalMV, s.TotalMV},
		{&view.rawOpen, s.rawOpen}, {&view.rawHigh, s.rawHigh}, {&view.rawLow, s.rawLow},
		{&view.rawClose, s.rawClose}, {&view.rawPrevClose, s.rawPrevClose},
	} {
		*column.dst = maskInfiniteValues(column.src[:min(end, len(column.src))])
	}
	view.High, view.Low = alignedValues(view.High, end), alignedValues(view.Low, end)
	// A physically sliced input keeps cumulative builtins and snapshots inside
	// the requested prefix. Locals share this exact date axis.
	view.customLocals = make([][]float64, len(c.steps))
	c.evaluate(view)
	return view
}

// EvalCustomIndicator renders the prefix ending at evalIdx. A negative index selects the full series.
func EvalCustomIndicator(c *CompiledCustomIndicator, s *Series, evalIdx int) EvalCustomIndicatorResult {
	result := EvalCustomIndicatorResult{Series: []CustomIndicatorSeriesResult{}, MinBars: 1}
	if c == nil {
		result.Errors = []string{"自定义指标未编译"}
		return result
	}
	result.ID, result.Name, result.Abbr, result.Kind = c.id, c.name, c.abbr, c.kind
	result.MinBars = c.minBars
	end := s.Len()
	if evalIdx >= end {
		result.Errors = []string{"求值位置超过输入序列"}
		return result
	}
	if evalIdx >= 0 {
		end = evalIdx + 1
	}
	var view *Series
	start := 0
	if end > 0 {
		prefix, offset := s.prefix(end)
		view = c.evaluationView(prefix, prefix.Len())
		start = offset
	}
	for _, output := range c.outputs {
		out := CustomIndicatorSeriesResult{
			Key: output.key, Label: output.label, Type: output.kind, Color: output.color,
			Values: make([]*float64, end),
		}
		if view != nil {
			out.Values = NullableValues(view.customLocals[output.slot])
			// A zero is a known non-hit for formulas. Suppress its glyph only
			// on the marker wire, after all formula consumers have run.
			if output.kind == "marker" {
				for i, v := range out.Values {
					if v != nil && *v == 0 {
						out.Values[i] = nil
					}
				}
			}
			if output.kind == "cond_bar" {
				out.Colors = customRuleColors(view, out.Values, output.rules)[start:]
			}
			out.Values = out.Values[start:]
		}
		result.Series = append(result.Series, out)
	}
	return result
}

// NullableValues prepares a chart line, preserving zero and omitting unknowns.
func NullableValues(values []float64) []*float64 {
	numbers := make([]float64, len(values))
	out := make([]*float64, len(values))
	for i, value := range values {
		if finite(value) {
			numbers[i] = value
			out[i] = &numbers[i]
		}
	}
	return out
}

func customRuleColors(view *Series, values []*float64, rules []compiledColorRule) []string {
	colors := make([]string, len(values))
	for _, rule := range rules {
		for i, condition := range evalNode(rule.condition, view) {
			if values[i] != nil && colors[i] == "" && finite(condition) && condition != 0 {
				colors[i] = rule.color
			}
		}
	}
	return colors
}

// EvalCustomIndicators renders several compiled definitions against the same input prefix.
func EvalCustomIndicators(compiled []*CompiledCustomIndicator, s *Series, evalIdx int) []EvalCustomIndicatorResult {
	results := make([]EvalCustomIndicatorResult, 0, len(compiled))
	for _, indicator := range compiled {
		results = append(results, EvalCustomIndicator(indicator, s, evalIdx))
	}
	return results
}

const tdxMissingIdent = "drawnull"

// ParseTDXFormulaBlock imports editable formula structure. The user still supplies
// Glossary.Summary before saving, and RawFormula preserves the original text.
func ParseTDXFormulaBlock(raw string) FormulaParseResult {
	p := tdxImporter{
		result: FormulaParseResult{Spec: CustomIndicatorSpec{
			ID: "tdx_import", Name: "通达信公式", Abbr: "TDX", Kind: "pane",
			Glossary: TermGlossary{Origin: GlossaryOriginCustom}, RawFormula: raw,
		}},
		keys: make(map[string]string), usedKeys: make(map[string]bool),
		aliases: make(map[string]string), warned: make(map[string]bool), barIndex: -1,
	}
	clean, err := stripTDXComments(strings.TrimPrefix(raw, "\ufeff"))
	if err != nil {
		p.result.Errors = append(p.result.Errors, err.Error())
		return p.result
	}
	clean = strings.ReplaceAll(strings.ReplaceAll(clean, "\r\n", "\n"), "\r", "\n")
	parts, err := splitTDXParts(clean, ';')
	if err != nil {
		p.result.Errors = append(p.result.Errors, err.Error())
		return p.result
	}
	p.prepareNames(parts)
	for i, part := range parts {
		p.importStatement(part, fmt.Sprintf("第 %d 段", i+1))
	}
	for _, output := range p.result.Spec.Outputs {
		if output.Type != "none" {
			return p.result
		}
	}
	p.result.Errors = append(p.result.Errors, "公式至少需要一条可视输出")
	return p.result
}

type tdxImporter struct {
	result   FormulaParseResult
	keys     map[string]string // original name to output or variable key
	usedKeys map[string]bool
	aliases  map[string]string // named plots also used as variables
	warned   map[string]bool
	barIndex int
}

func stripTDXComments(raw string) (string, error) {
	var clean strings.Builder
	var quote rune
	block := 0
	for i, runes := 0, []rune(raw); i < len(runes); i++ {
		ch := runes[i]
		switch {
		case quote != 0:
			clean.WriteRune(ch)
			if ch == quote {
				if i+1 < len(runes) && runes[i+1] == quote {
					i++
					clean.WriteRune(quote)
				} else {
					quote = 0
				}
			}
		case block > 0:
			if ch == '{' {
				block++
			} else if ch == '}' {
				block--
			}
		case ch == '\'' || ch == '"':
			quote = ch
			clean.WriteRune(ch)
		case ch == '{':
			block++
			clean.WriteByte(' ')
		case ch == '/' && i+1 < len(runes) && runes[i+1] == '/':
			for i+1 < len(runes) && runes[i+1] != '\n' && runes[i+1] != '\r' {
				i++
			}
		default:
			clean.WriteRune(ch)
		}
	}
	if block != 0 || quote != 0 {
		return "", fmt.Errorf("通达信公式存在未结束的大括号注释或引号")
	}
	return clean.String(), nil
}

// splitTDXParts keeps separators inside parentheses or quoted labels intact.
// At statement level a newline can terminate a complete top-level expression.
func splitTDXParts(raw string, sep rune) ([]string, error) {
	var parts []string
	var quote rune
	depth, start := 0, 0
	appendPart := func(end int) {
		part := strings.TrimSpace(raw[start:end])
		if part != "" || sep == ',' {
			parts = append(parts, part)
		}
	}
	for i, ch := range raw {
		switch {
		case quote != 0:
			if ch == quote {
				quote = 0
			}
		case ch == '\'' || ch == '"':
			quote = ch
		case ch == '(':
			depth++
		case ch == ')':
			depth--
			if depth < 0 {
				return nil, fmt.Errorf("位置 %d 出现多余的右括号", i+1)
			}
		case depth == 0 && (ch == sep || sep == ';' && ch == '\n' && tdxEndsStatement(raw[start:i], raw[i+1:])):
			appendPart(i)
			start = i + 1
		}
	}
	if depth != 0 || quote != 0 {
		return nil, fmt.Errorf("通达信公式存在未闭合的括号或引号")
	}
	appendPart(len(raw))
	return parts, nil
}

func tdxEndsStatement(before, after string) bool {
	before = strings.TrimSpace(before)
	if before == "" {
		return true
	}
	next := strings.TrimSpace(after)
	last := before[len(before)-1]
	if strings.ContainsRune("+-*/><=!:,&|(", rune(last)) ||
		next != "" && strings.ContainsRune("+-*/><=,&|", rune(next[0])) {
		return false
	}
	words := strings.Fields(before)
	if logic := strings.ToUpper(words[len(words)-1]); logic == "AND" || logic == "OR" || logic == "NOT" {
		return false
	}
	nextWord := tdxWord.FindStringIndex(next)
	if len(nextWord) != 2 || nextWord[0] != 0 {
		return true
	}
	logic := strings.ToUpper(next[:nextWord[1]])
	return logic != "AND" && logic != "OR"
}

var tdxAssignment = regexp.MustCompile(`^([\pL_…][\pL\pN_…]*)\s*(:=|:)\s*([\s\S]*)$`)
var tdxWord = regexp.MustCompile(`[\pL_…][\pL\pN_…]*`)

func (p *tdxImporter) nextKey(prefix string) string {
	for i := 1; ; i++ {
		key := prefix + strconv.Itoa(i)
		if !p.usedKeys[key] && !allowedIdents[key] {
			p.usedKeys[key] = true
			return key
		}
	}
}

func (p *tdxImporter) prepareNames(parts []string) {
	// Reserve explicit ASCII names before assigning numbered keys.
	for _, part := range parts {
		if m := tdxAssignment.FindStringSubmatch(part); m != nil {
			name := strings.ToLower(m[1])
			if validCustomKey(name) {
				p.usedKeys[name] = true
			}
		}
	}
	var namedOutputs []string
	used := make(map[string]bool)
	for _, part := range parts {
		m := tdxAssignment.FindStringSubmatch(part)
		if m == nil {
			continue
		}
		name := strings.ToLower(m[1])
		key := name
		if !validCustomKey(key) {
			prefix := "out"
			if m[2] == ":=" {
				prefix = "v"
			}
			key = p.nextKey(prefix)
		}
		p.keys[name] = key
		if m[2] == ":" {
			namedOutputs = append(namedOutputs, name)
		}
		for _, word := range tdxWord.FindAllString(strings.ToLower(m[3]), -1) {
			if word != name {
				used[word] = true
			}
		}
	}
	for _, name := range namedOutputs {
		if used[name] && p.aliases[name] == "" {
			p.aliases[name] = p.nextKey("tdx_value")
		}
	}
}

func (p *tdxImporter) importStatement(part, location string) {
	if m := tdxAssignment.FindStringSubmatch(part); m != nil {
		name := strings.ToLower(m[1])
		fields, _ := splitTDXParts(m[3], ',')
		expr := p.expression(fields[0], location, name)
		if m[2] == ":=" {
			p.result.Spec.Vars = append(p.result.Spec.Vars, CustomIndicatorVar{Key: p.keys[name], Expression: expr})
			return
		}
		if alias := p.aliases[name]; alias != "" {
			p.result.Spec.Vars = append(p.result.Spec.Vars, CustomIndicatorVar{Key: alias, Expression: expr})
			expr = alias
		}
		kind, color := p.style(fields[1:], "line", location)
		p.addOutput(p.keys[name], m[1], expr, kind, color)
		return
	}
	fields, _ := splitTDXParts(part, ',')
	call := fields[0]
	open := strings.IndexByte(call, '(')
	if open >= 0 {
		name := strings.ToUpper(strings.TrimSpace(call[:open]))
		switch {
		case name == "STICKLINE" || name == "DRAWTEXT" || name == "DRAWICON":
			p.importDrawing(name, call[open:], fields[1:], location)
			return
		case strings.HasPrefix(name, "DRAW") && name != "DRAWNULL":
			p.warn(location + " 的 " + name + " 为通达信专用绘图，未转换")
			p.rewrite(call, location, "")
			return
		}
	}
	kind, color := p.style(fields[1:], "line", location)
	p.addOutput(p.nextKey("out"), "公式输出", p.expression(call, location, ""), kind, color)
}

func (p *tdxImporter) addOutput(key, label, expr, kind, color string) {
	p.result.Spec.Outputs = append(p.result.Spec.Outputs, CustomIndicatorOutput{
		Key: key, Label: label, Expression: expr, Type: kind, Color: color,
	})
}

func (p *tdxImporter) importDrawing(name, call string, styles []string, location string) {
	closeAt := tdxClosingParen([]rune(call), 0)
	runes := []rune(call)
	if closeAt < 0 || strings.TrimSpace(string(runes[closeAt+1:])) != "" {
		p.result.Errors = append(p.result.Errors, location+" 的 "+name+" 绘图语法无效")
		return
	}
	args, _ := splitTDXParts(string(runes[1:closeAt]), ',')
	arity := 3
	if name == "STICKLINE" {
		arity = 5
	}
	if len(args) != arity || args[0] == "" || args[1] == "" || args[2] == "" {
		p.result.Errors = append(p.result.Errors, fmt.Sprintf("%s 的 %s 需要 %d 个完整参数", location, name, arity))
		return
	}
	condition := p.expression(args[0], location, "")
	_, color := p.style(styles, "line", location)
	if name != "STICKLINE" {
		p.expression(args[1], location, "") // Position isn't part of the marker wire contract.
		label := "图标 " + args[2]
		if name == "DRAWTEXT" {
			text := args[2]
			if len(text) < 2 || (text[0] != '\'' && text[0] != '"') || text[len(text)-1] != text[0] {
				p.result.Errors = append(p.result.Errors, location+" 的 DRAWTEXT 文字须使用引号")
				return
			}
			label = strings.ReplaceAll(text[1:len(text)-1], text[:1]+text[:1], text[:1])
		} else {
			p.expression(args[2], location, "")
		}
		p.addOutput(p.nextKey("marker"), label, condition, "marker", color)
		return
	}
	first := p.expression(args[1], location, "")
	second := p.expression(args[2], location, "")
	p.expression(args[3], location, "")
	p.expression(args[4], location, "")
	top := first
	if tdxZero(first) {
		top = second
	}
	// The wire format has one value per bar and one shared expression for all color rules.
	if p.barIndex < 0 {
		p.barIndex = len(p.result.Spec.Outputs)
		key := "cond_bar"
		if p.usedKeys[key] {
			key = p.nextKey("bars")
		}
		p.addOutput(key, "条件柱", top, "cond_bar", color)
	}
	bar := &p.result.Spec.Outputs[p.barIndex]
	if !strings.EqualFold(strings.Join(strings.Fields(top), ""), strings.Join(strings.Fields(bar.Expression), "")) {
		p.warn(location + " 的 STICKLINE 柱顶与首条不同，合并后沿用首条柱顶，原始公式已保留")
	}
	bar.Rules = append(bar.Rules, CondColorRule{Condition: condition, Color: color, Legend: args[0]})
}

func tdxZero(expr string) bool {
	n, err := parseExpr(expr)
	if err != nil {
		return false
	}
	value, _ := bindCustomLocals(n, func(name string) (node, error) { return identNode{name: name}, nil })
	number, ok := value.(numNode)
	return ok && number.val == 0
}

var tdxColors = map[string]string{
	"COLORRED": "up", "COLOR0000FF": "up",
	"COLORGREEN": "down", "COLOR00FF00": "down",
	"COLORBLUE": "accent", "COLORFF0000": "accent",
	"COLORYELLOW": "warn", "COLOR00FFFF": "warn",
	"COLORCYAN": "cyan", "COLORFFFF00": "cyan",
	"COLORWHITE": "muted", "COLORGRAY": "muted", "COLORGREY": "muted", "COLORFFFFFF": "muted",
}

func (p *tdxImporter) style(styles []string, kind, location string) (string, string) {
	color := customColor("")
	hidden := false
	for _, style := range styles {
		style = strings.ToUpper(strings.TrimSpace(style))
		switch style {
		case "NODRAW":
			hidden = true
		case "STICK", "COLORSTICK", "VOLSTICK":
			kind = "histogram"
		case "DOTLINE":
			kind = "hline"
		case "POINTDOT":
			kind = "marker"
		default:
			if tone, ok := tdxColors[style]; ok {
				color = tone
			} else if strings.HasPrefix(style, "COLOR") {
				p.warn(location + " 的颜色 " + style + " 无法映射到语义色，已降级为 accent")
				color = "accent"
			} else if width, ok := strings.CutPrefix(style, "LINETHICK"); ok && len(width) == 1 && width[0] >= '1' && width[0] <= '9' {
				// Line width is display-only and has no representation in the wire contract.
			} else {
				p.warn(location + " 的样式 " + style + " 未转换")
			}
		}
	}
	if hidden {
		kind = "none"
	}
	return kind, color
}

var tdxTerminalFields = map[string]string{
	"DYNAINFO": "依赖终端实时行情", "FROMOPEN": "依赖盘中开市计时",
	"CURRBARSCOUNT": "从最新柱倒数，会引用后续柱位置", "FINANCE": "未接入通达信财务字段编号",
	"SAFESCORE": "依赖终端扫雷评分", "CPX": "依赖终端专属指标",
	"CAPITAL": "未接入通达信流通股本口径", "TOTALCAPITAL": "未接入通达信总股本口径",
	"ISLASTBAR": "依赖终端所见的最后一根柱", "PERIOD": "依赖终端当前图表周期",
	"TOTALFZNUM": "依赖终端交易时段分钟数", "DATE": "未接入通达信日期编码",
}

func (p *tdxImporter) warn(message string) {
	if !p.warned[message] {
		p.warned[message] = true
		p.result.Warnings = append(p.result.Warnings, message)
	}
}

func (p *tdxImporter) expression(src, location, self string) string {
	expr := p.rewrite(src, location, self)
	if _, err := parseExpr(expr); err != nil {
		p.result.Errors = append(p.result.Errors, fmt.Sprintf("%s 表达式无效：%v", location, err))
	}
	return expr
}

func isTDXWordStart(ch rune) bool {
	return unicode.IsLetter(ch) || ch == '_' || ch == '…'
}

func (p *tdxImporter) rewrite(src, location, self string) string {
	var out strings.Builder
	runes := []rune(src)
	for i := 0; i < len(runes); {
		ch := runes[i]
		if isTDXWordStart(ch) {
			next := i + 1
			for next < len(runes) && (isTDXWordStart(runes[next]) || unicode.IsDigit(runes[next])) {
				next++
			}
			word := string(runes[i:next])
			key := strings.ToLower(word)
			open := next
			for open < len(runes) && unicode.IsSpace(runes[open]) {
				open++
			}
			call := open < len(runes) && runes[open] == '('
			switch {
			case !call && p.aliases[key] != "" && key != self:
				word = p.aliases[key]
			case !call && p.keys[key] != "":
				word = p.keys[key]
			default:
				terminal := strings.ToUpper(word)
				if reason := tdxTerminalFields[terminal]; reason != "" {
					p.warn(location + " 的 " + terminal + " " + reason + "，已降级为缺测")
					word = tdxMissingIdent
					if call {
						if closeAt := tdxClosingParen(runes, open); closeAt >= 0 {
							p.rewrite(string(runes[open+1:closeAt]), location, self)
							next = closeAt + 1
						}
					}
				}
			}
			out.WriteString(word)
			i = next
			continue
		}
		if ch == '<' && i+1 < len(runes) && runes[i+1] == '>' {
			out.WriteString("!=")
			i += 2
			continue
		}
		if ch == '=' && (i == 0 || !strings.ContainsRune("<>!=:", runes[i-1])) && (i+1 == len(runes) || runes[i+1] != '=') {
			out.WriteByte('=')
		}
		out.WriteRune(ch)
		i++
	}
	return strings.TrimSpace(out.String())
}

func tdxClosingParen(runes []rune, open int) int {
	var quote rune
	depth := 0
	for i := open; i < len(runes); i++ {
		ch := runes[i]
		switch {
		case quote != 0:
			if ch == quote {
				quote = 0
			}
		case ch == '\'' || ch == '"':
			quote = ch
		case ch == '(':
			depth++
		case ch == ')':
			depth--
			if depth == 0 {
				return i
			}
		}
	}
	return -1
}

// BuiltinCustomIndicatorTemplates returns independent editable copies of the two starter definitions.
func BuiltinCustomIndicatorTemplates() []CustomIndicatorSpec {
	return []CustomIndicatorSpec{
		{
			ID: "custom_multi_color_vol", Name: "自定义多色量柱", Abbr: "MVOL", Kind: "pane",
			Vars: []CustomIndicatorVar{{Key: "N", Expression: "5"}},
			Outputs: []CustomIndicatorOutput{
				{Key: "volume", Label: "多色量柱", Expression: "V", Type: "cond_bar", Rules: []CondColorRule{
					{Condition: "V>=1.5*MA(V,N) AND C>=O", Color: "up", Legend: "放量阳线"},
					{Condition: "V>=1.5*MA(V,N) AND C<O", Color: "down", Legend: "放量阴线"},
					{Condition: "V<0.7*MA(V,N) AND C>=O", Color: "warn", Legend: "缩量阳线"},
					{Condition: "1==1", Color: "muted", Legend: "常规量柱"},
				}},
				{Key: "mv5", Label: "5 日均量", Expression: "MA(V,N)", Type: "line", Color: "cyan"},
			},
			Glossary: TermGlossary{
				Origin: GlossaryOriginCustom, Summary: "按成交量相对 5 日均量的倍数和 K 线阴阳分色。",
				FormulaHint: "放量为当日量至少是 5 日均量的 1.5 倍，缩量阳线低于 0.7 倍，颜色采用首条命中规则。",
				Caveat:      "颜色只描述量价状态，不能单独作为交易依据。缺测量柱留空。",
			},
		},
		{
			ID: "custom_xys_lines", Name: "自定义动量双线 XYS", Abbr: "XYS", Kind: "pane",
			Vars: []CustomIndicatorVar{
				{Key: "WY1", Expression: "(2*C+H+L)/3"},
				{Key: "WY4", Expression: "EMA(EMA(EMA(WY1,3),3),3)"},
				{Key: "XYS0", Expression: "(WY4/REF(WY4,1)-1)*100"},
			},
			Outputs: []CustomIndicatorOutput{
				{Key: "xys1", Label: "XYS1 快线", Expression: "MA(XYS0,2)", Type: "line", Color: "accent"},
				{Key: "xys2", Label: "XYS2 慢线", Expression: "MA(XYS0,3)", Type: "line", Color: "warn"},
			},
			Glossary: TermGlossary{
				Origin: GlossaryOriginCustom, Summary: "对三次平滑的加权价格计算日变化率，再取快慢两条均线查看短期动量。",
				FormulaHint: "XYS0 为 EMA³((2C+H+L)/3,3) 的日环比百分比，XYS1 和 XYS2 为 XYS0 的 2 日和 3 日均值。",
				Caveat:      "交叉只描述动量变化，价格缺失时不得用零值续算。",
			},
		},
	}
}
