package screener

import (
	"sort"
)

// EvalValueAtDate uses exactly the same initialization as EvalSeries.
// Restrict the end of the input, never its historical start.
func (p *Program) EvalValueAtDate(s *Series, targetDate string) (float64, bool) {
	idx := s.indexAt(targetDate)
	if p == nil || idx < 0 {
		return 0, false
	}
	v := p.valuesThrough(s, idx+1)[idx]
	if !finite(v) {
		return 0, false
	}
	return v, true
}

// UsedIdents 静态提取表达式 AST 中实际引用的全部标识符（含已绑定的自定义指标内部底层依赖，去重排序），用于按需懒加载辅助数据集，避免字符串误匹配。
func (p *Program) UsedIdents() []string {
	if p == nil || p.root == nil {
		return nil
	}
	seen := map[string]struct{}{}
	collectIdents(p.root, seen)
	for _, name := range p.customFields {
		seen[name] = struct{}{}
	}
	if len(seen) == 0 {
		return nil
	}
	out := make([]string, 0, len(seen))
	for k := range seen {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func collectIdents(n node, seen map[string]struct{}) {
	switch x := n.(type) {
	case identNode:
		seen[x.name] = struct{}{}
	case unaryNode:
		collectIdents(x.expr, seen)
	case binaryNode:
		collectIdents(x.left, seen)
		collectIdents(x.right, seen)
	case callNode:
		for _, a := range x.args {
			collectIdents(a, seen)
		}
	}
}
