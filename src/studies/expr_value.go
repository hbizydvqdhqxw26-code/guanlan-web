package screener

import (
	"math"
	"sort"
)

// EvalValueAtDate 在目标交易日按公式自身 RequiredBars 窗口求值并返回数值结果（用于任意公式排序 SortExpr）。
// 若目标日缺失、样本不足或求值为 NaN/Inf，返回 (0, false)，绝不用旧 K 线或 0 值顶替。
func (p *Program) EvalValueAtDate(s *Series, targetDate string) (float64, bool) {
	if p == nil || s == nil || targetDate == "" {
		return 0, false
	}
	idx := -1
	for i := len(s.Dates) - 1; i >= 0; i-- {
		if s.Dates[i] == targetDate {
			idx = i
			break
		}
		if s.Dates[i] < targetDate {
			break
		}
	}
	if idx < 0 {
		return 0, false
	}
	sub := s.WindowEndingAt(idx, p.RequiredBars())
	if sub == nil || sub.Len() == 0 {
		return 0, false
	}
	vals := evalNode(p.root, sub)
	if len(vals) == 0 {
		return 0, false
	}
	v := vals[len(vals)-1]
	if math.IsNaN(v) || math.IsInf(v, 0) {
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
