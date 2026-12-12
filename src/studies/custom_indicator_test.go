package screener

import (
	"bytes"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"golang.org/x/text/encoding/simplifiedchinese"
)

func customTestSeries(n int) *Series {
	s := &Series{Code: "sh600000"}
	start := time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC)
	for i := range n {
		price := 20 + math.Sin(float64(i)/3) + float64(i)/10
		s.Dates = append(s.Dates, start.AddDate(0, 0, i).Format("2006-01-02"))
		s.Close = append(s.Close, price)
		s.Open = append(s.Open, price-0.5)
		s.High = append(s.High, price+1)
		s.Low = append(s.Low, price-1)
		s.Volume = append(s.Volume, 10)
		previous := price
		if i > 0 {
			previous = s.Close[i-1]
		}
		s.PrevClose = append(s.PrevClose, previous)
	}
	return s
}

func customTestSpec() CustomIndicatorSpec {
	return CustomIndicatorSpec{
		ID: "test_custom", Name: "测试指标", Abbr: "T", Kind: "pane",
		Glossary: TermGlossary{Summary: "计算测试输入"},
		Outputs:  []CustomIndicatorOutput{{Key: "signal", Type: "line", Expression: "close"}},
	}
}

func mustCompileCustom(t testing.TB, spec CustomIndicatorSpec) *CompiledCustomIndicator {
	t.Helper()
	compiled, err := CompileCustomIndicator(spec)
	if err != nil {
		t.Fatal(err)
	}
	return compiled
}

func TestCustomIndicatorBuiltinsAndPrefixes(t *testing.T) {
	templates := BuiltinCustomIndicatorTemplates()
	s := customTestSeries(64)
	compiled := make([]*CompiledCustomIndicator, 0, len(templates))
	wantIDs := []string{"custom_multi_color_vol", "custom_xys_lines"}
	wantBars := []int{5, 31}
	if len(templates) != len(wantIDs) {
		t.Fatalf("templates: %d", len(templates))
	}
	for i, spec := range templates {
		validation := ValidateCustomIndicator(spec)
		if spec.ID != wantIDs[i] || spec.Glossary.Caveat == "" || !validation.Valid || validation.MinBars != wantBars[i] {
			t.Fatalf("%s validation: %+v", spec.ID, validation)
		}
		compiled = append(compiled, mustCompileCustom(t, spec))
	}
	s.Volume[4], s.Volume[5], s.Volume[6], s.Volume[7], s.Volume[8] = 40, 40, 5, math.Inf(1), 0
	s.Open[5] = s.Close[5] + 1
	all := EvalCustomIndicators(compiled, s, -1)
	volume := all[0].Series[0]
	if want := []string{"muted", "muted", "muted", "muted", "up", "down", "warn", "", "muted"}; !slices.Equal(volume.Colors[:9], want) {
		t.Fatalf("volume colors = %v, want %v", volume.Colors[:9], want)
	}
	if volume.Values[7] != nil || volume.Values[8] == nil || *volume.Values[8] != 0 || all[0].Series[1].Values[3] != nil {
		t.Fatal("missing and real zero values were conflated")
	}
	wire, err := json.Marshal(volume)
	if err != nil || !bytes.Contains(wire, []byte("40,40,5,null,0")) {
		t.Fatalf("missing value not represented as JSON null: %s, %v", wire, err)
	}
	for i, full := range all {
		for _, end := range []int{0, 4, 9, 30, s.Len() - 1} {
			prefix := EvalCustomIndicator(compiled[i], s, end)
			for j, out := range prefix.Series {
				if !reflect.DeepEqual(out.Values, full.Series[j].Values[:end+1]) {
					t.Fatalf("%s/%s at %d differs from full result", full.ID, out.Key, end)
				}
				if out.Type == "cond_bar" && !slices.Equal(out.Colors, full.Series[j].Colors[:end+1]) {
					t.Fatalf("%s/%s colors at %d differ from full result", full.ID, out.Key, end)
				}
			}
		}
	}
	// Independently model the seeded EMA and apply the source formula literally.
	price := make([]float64, s.Len())
	for i := range price {
		price[i] = (2*s.Close[i] + s.High[i] + s.Low[i]) / 3
	}
	for range 3 {
		var ema float64
		for i, value := range price {
			if i == 0 {
				ema = value
			} else {
				ema = (ema + value) / 2
			}
			price[i] = ema
		}
		price = price[2:]
	}
	var momentum []float64
	for i := 1; i < len(price); i++ {
		momentum = append(momentum, (price[i]/price[i-1]-1)*100)
	}
	for output, period := range []int{2, 3} {
		for i, value := range all[1].Series[output].Values {
			start := i - 7 - period + 1
			if start < 0 {
				if value != nil {
					t.Fatalf("XYS%d premature value at bar %d", output+1, i)
				}
				continue
			}
			var sum float64
			for _, v := range momentum[start : start+period] {
				sum += v
			}
			if value == nil || math.Abs(*value-sum/float64(period)) > 1e-10 {
				t.Fatalf("XYS%d bar %d: %v, want %v", output+1, i, value, sum/float64(period))
			}
		}
	}
}

func TestCustomIndicatorValidation(t *testing.T) {
	tests := []struct {
		name, want string
		edit       func(*CustomIndicatorSpec)
	}{
		{"summary", "Glossary.Summary", func(s *CustomIndicatorSpec) { s.Glossary.Summary = " \t" }},
		{"id", "ID", func(s *CustomIndicatorSpec) { s.ID = "Bad-id" }},
		{"kind", "Kind", func(s *CustomIndicatorSpec) { s.Kind = "chart" }},
		{"name", "Abbr", func(s *CustomIndicatorSpec) { s.Abbr = " " }},
		{"color hex", "#8b5cf6", func(s *CustomIndicatorSpec) { s.Outputs[0].Color = "#8b5cf6" }},
		{"color purple", "purple", func(s *CustomIndicatorSpec) { s.Outputs[0].Color = "purple" }},
		{"rule color", "indigo", func(s *CustomIndicatorSpec) {
			s.Outputs[0].Type = "cond_bar"
			s.Outputs[0].Rules = []CondColorRule{{Condition: "1", Color: "indigo"}}
		}},
		{"missing rules", "signal", func(s *CustomIndicatorSpec) { s.Outputs[0].Type = "cond_bar" }},
		{"all hidden", "非 none", func(s *CustomIndicatorSpec) { s.Outputs[0].Type = "none" }},
		{"forward", "变量 First", func(s *CustomIndicatorSpec) {
			s.Vars = []CustomIndicatorVar{{Key: "First", Expression: "second"}, {Key: "Second", Expression: "close"}}
		}},
		{"variable cycle", "变量 First", func(s *CustomIndicatorSpec) {
			s.Vars = []CustomIndicatorVar{{Key: "First", Expression: "second"}, {Key: "Second", Expression: "first"}}
		}},
		{"self", "变量 First", func(s *CustomIndicatorSpec) {
			s.Vars = []CustomIndicatorVar{{Key: "First", Expression: "FIRST+1"}}
		}},
		{"output cycle", "输出 signal", func(s *CustomIndicatorSpec) {
			s.Outputs[0].Expression = "other"
			s.Outputs = append(s.Outputs, CustomIndicatorOutput{Key: "other", Expression: "signal", Type: "line"})
		}},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			spec := customTestSpec()
			tc.edit(&spec)
			v := ValidateCustomIndicator(spec)
			_, err := CompileCustomIndicator(spec)
			if v.Valid || !strings.Contains(strings.Join(v.Errors, " "), tc.want) || err == nil {
				t.Fatalf("validation: %+v, compile error: %v", v, err)
			}
		})
	}
	spec := customTestSpec()
	spec.Vars = []CustomIndicatorVar{
		{Key: "FIRST", Expression: "ema(close, 3)"},
		{Key: "Second", Expression: "ma(first,2)"},
	}
	spec.Outputs[0] = CustomIndicatorOutput{Key: "signal", Expression: "ref(Hidden,2)", Type: "cond_bar",
		Rules: []CondColorRule{{Condition: "ma(second, 12)>0"}}}
	spec.Outputs = append(spec.Outputs, CustomIndicatorOutput{Key: "hidden", Expression: "SECOND", Type: "none"})
	v := ValidateCustomIndicator(spec)
	c := mustCompileCustom(t, spec)
	if !v.Valid || v.MinBars != 22 || !slices.Equal(v.References, []string{"custom.test_custom.signal"}) || c.glossary.Origin != GlossaryOriginCustom {
		t.Fatalf("dependency depth/default/reference: %+v, origin %s", v, c.glossary.Origin)
	}
	out := EvalCustomIndicator(c, customTestSeries(20), -1).Series[0]
	if out.Colors[3] != "" || out.Colors[19] != "accent" {
		t.Fatalf("condition history or default color wrong: %v", out.Colors)
	}
}

func TestCustomIndicatorCausalCacheAndConcurrency(t *testing.T) {
	const ref = "custom.test_custom.signal"
	spec := customTestSpec()
	spec.Vars = []CustomIndicatorVar{{Key: "recent", Expression: "ma(close, 2)"}}
	spec.Outputs[0].Expression = "dma(recent, .5)"
	spec.Outputs = append(spec.Outputs, CustomIndicatorOutput{Key: "secret", Expression: "roe", Type: "none"})
	if err := ValidateExprWithCustom("custom.test_custom.secret", []CustomIndicatorSpec{spec}); err == nil || !strings.Contains(err.Error(), "隐藏") {
		t.Fatalf("hidden output: %v", err)
	}
	program, err := Compile(ref)
	if err != nil {
		t.Fatal(err)
	}
	compiled := mustCompileCustom(t, spec)
	if visible, err := CompileWithCustom(ref, []CustomIndicatorSpec{spec}); err != nil || visible.UsesPureSnapshot() {
		t.Fatalf("hidden ROE data changed the visible output's dependencies: %v, %v", visible, err)
	}
	s := customTestSeries(64)
	s.Scalars = map[string]float64{"roe": 18}
	if err := s.SetCustomIndicators([]CustomIndicatorSpec{spec}); err != nil {
		t.Fatal(err)
	}
	hidden, err := EvalExpr("custom.test_custom.secret", s)
	if err != nil || !math.IsNaN(hidden[len(hidden)-1]) {
		t.Fatalf("hidden output exposed: %v, %v", hidden, err)
	}
	for _, end := range []int{4, 15, 63} {
		prefix := EvalCustomIndicator(compiled, s, end)
		last := *prefix.Series[0].Values[end]
		if v, ok := program.EvalValueAtDate(s, s.Dates[end]); !ok || v != last {
			t.Fatalf("historical cached DMA: bar %d got %v/%v want %v", end, v, ok, last)
		}
		hidden := prefix.Series[1].Values[end]
		if end < s.Len()-1 && hidden != nil || end == s.Len()-1 && (hidden == nil || *hidden != 18) {
			t.Fatalf("snapshot leaked or dropped at bar %d: %v", end, hidden)
		}
	}
	if _, ok := program.EvalValueAtDate(customTestSeries(12), s.Dates[5]); ok {
		t.Fatal("missing registration returned a known value")
	}
	replacement := customTestSpec()
	replacement.Outputs[0].Expression = "volume"
	if err := s.SetCustomIndicators([]CustomIndicatorSpec{replacement}); err != nil {
		t.Fatal(err)
	}
	const workers = 16
	const stocks = 5000
	baseline := *EvalCustomIndicator(compiled, customTestSeries(64), -1).Series[0].Values[63]
	var group sync.WaitGroup
	for worker := range workers {
		group.Go(func() {
			for i := worker; i < stocks; i += workers {
				other := customTestSeries(64)
				change := float64(i) / 100
				other.Close[63] += change
				value := EvalCustomIndicator(compiled, other, -1).Series[0].Values[63]
				if value == nil || math.Abs(*value-(baseline+change/4)) > 1e-10 {
					t.Errorf("concurrent compiled evaluation for stock %d: %v", i, value)
					return
				}
			}
			for i := range 8 {
				v, err := EvalExpr(ref, s)
				if err != nil || v[s.Len()-1] != 10 {
					t.Errorf("shared cache value: %v, %v", v, err)
					return
				}
				v[s.Len()-1] = float64(i) // Returned buffers must be caller-owned.
			}
		})
	}
	group.Wait()
}

func TestParseTDXFormulaBlock(t *testing.T) {
	raw := `{ 跨行注释
忽略:=DYNAINFO(99); }
倍量:=V>REF(V,1)*2; // 行尾注释
顶底:=IF(倍量 AND NOT(C=O),
  C<>O, 0)
量能柱:V,COLORSTICK,COLOR00FF00
STICKLINE(顶底, 0, MA(V,2), 2, 0),COLORRED;
STICKLINE(V>0, MA(V,2), 0, 2, 0),COLORFF00FF
DRAWTEXT(倍量,LOW,'信号; {注字} // ''强'''),COLORYELLOW;
DRAWICON(顶底,LOW*0.98,9),COLORBLUE;
隐藏:V,NODRAW,LINETHICK9;
虚量:DYNAINFO(8)+FINANCE(46)+CPX+CURRBARSCOUNT+FROMOPEN+TOTALCAPITAL+CAPITAL+SAFESCORE+ISLASTBAR,COLORGRAY
平线:0,DOTLINE,COLORCYAN
点线:V>REF(V,1),POINTDOT,COLORWHITE`
	parsed := ParseTDXFormulaBlock(raw)
	if len(parsed.Errors) != 0 || parsed.Spec.RawFormula != raw || parsed.Spec.Glossary.Origin != GlossaryOriginCustom {
		t.Fatalf("parse: %+v", parsed)
	}
	if len(parsed.Spec.Vars) != 2 || len(parsed.Spec.Outputs) != 8 {
		t.Fatalf("unexpected structure: %+v", parsed.Spec)
	}
	volume, bar, marker, icon := parsed.Spec.Outputs[0], parsed.Spec.Outputs[1], parsed.Spec.Outputs[2], parsed.Spec.Outputs[3]
	if volume.Label != "量能柱" || !customKeyPattern.MatchString(volume.Key) || volume.Type != "histogram" || volume.Color != "down" {
		t.Fatalf("volume output: %+v", volume)
	}
	if condition := parsed.Spec.Vars[1].Expression; !strings.Contains(condition, parsed.Spec.Vars[0].Key) ||
		strings.Contains(condition, "倍量") || !strings.Contains(condition, "==") || !strings.Contains(condition, "!=") {
		t.Fatalf("rewritten expression: %s", condition)
	}
	if bar.Type != "cond_bar" || bar.Expression != "MA(V,2)" || len(bar.Rules) != 2 || bar.Rules[0].Color != "up" || bar.Rules[1].Color != "accent" {
		t.Fatalf("nested or ordered STICKLINE: %+v", bar)
	}
	if marker.Type != "marker" || marker.Label != "信号; {注字} // '强'" || icon.Type != "marker" || icon.Label != "图标 9" ||
		parsed.Spec.Outputs[4].Type != "none" || parsed.Spec.Outputs[6].Type != "hline" || parsed.Spec.Outputs[7].Type != "marker" {
		t.Fatalf("marker and style import: %+v", parsed.Spec.Outputs)
	}
	for _, name := range []string{"COLORFF00FF", "DYNAINFO", "FINANCE", "CPX", "CURRBARSCOUNT", "FROMOPEN", "TOTALCAPITAL", "CAPITAL", "SAFESCORE", "ISLASTBAR"} {
		if !strings.Contains(strings.Join(parsed.Warnings, "\n"), " "+name+" ") {
			t.Errorf("expected %s warning, got %v", name, parsed.Warnings)
		}
	}
	parsed.Spec.Glossary.Summary = "验证公式结构与绘图信号"
	c := mustCompileCustom(t, parsed.Spec)
	s := customTestSeries(4)
	s.Volume[2] = 40
	result := EvalCustomIndicator(c, s, -1)
	if result.Series[1].Values[0] != nil || result.Series[1].Colors[0] != "" || result.Series[1].Colors[2] != "up" ||
		result.Series[2].Values[1] != nil || result.Series[2].Values[2] == nil || *result.Series[2].Values[2] != 1 {
		t.Fatalf("imported rules and markers: %+v", result.Series)
	}
	for i, v := range result.Series[5].Values {
		if v != nil {
			t.Fatalf("unsupported terminal data fabricated at bar %d", i)
		}
	}
}

func TestParseTDXFormulaMalformedAndNamedOutputReuse(t *testing.T) {
	for _, input := range []string{"", "a:=1;", "{ broken", "x:(V))", "STICKLINE(1,0,V)", "DRAWTEXT(1,V,失败)", "输出:;"} {
		if result := ParseTDXFormulaBlock(input); len(result.Errors) == 0 {
			t.Errorf("%q must produce a structured parse error", input)
		}
	}
	parsed := ParseTDXFormulaBlock("均量:MA(V,2)\r信号:=V>均量\r买入:信号 AND\r C>0;")
	if len(parsed.Errors) != 0 {
		t.Fatal(parsed.Errors)
	}
	parsed.Spec.Glossary.Summary = "测试通达信命名输出复用"
	result := EvalCustomIndicator(mustCompileCustom(t, parsed.Spec), customTestSeries(5), -1)
	if result.Series[1].Values[0] != nil || result.Series[1].Values[2] == nil || *result.Series[1].Values[2] != 0 {
		t.Fatalf("named output dependency: %+v", result.Series)
	}
}

func TestParseTDXFormulaOriginals(t *testing.T) {
	dir := `D:\AI-Workspace\projects\2026-11_quanti-trial\assets\理想论坛指标原件`
	files, err := filepath.Glob(filepath.Join(dir, "*.txt"))
	if err != nil {
		t.Fatal(err)
	}
	if len(files) == 0 {
		t.Skip("external formula originals are not present on this machine")
	}
	if len(files) < 6 {
		t.Fatalf("expected at least six originals, found %d", len(files))
	}
	for _, file := range files {
		t.Run(filepath.Base(file), func(t *testing.T) {
			raw, err := os.ReadFile(file)
			if err != nil {
				t.Fatal(err)
			}
			var text strings.Builder
			for _, line := range bytes.SplitAfter(raw, []byte("\n")) {
				if !utf8.Valid(line) {
					// 捕捞季节 has a GBK output label in an otherwise ASCII/UTF-8 file.
					line, err = simplifiedchinese.GBK.NewDecoder().Bytes(line)
					if err != nil {
						t.Fatal(err)
					}
				}
				text.Write(line)
			}
			result := ParseTDXFormulaBlock(text.String())
			if len(result.Errors) != 0 || len(result.Spec.Outputs) == 0 {
				t.Fatalf("original parse failed: %v (warnings %v)", result.Errors, result.Warnings)
			}
			result.Spec.Glossary.Summary = "测试样本公式"
			compiled, err := CompileCustomIndicator(result.Spec)
			if filepath.Base(file) == "机构龙头.txt" {
				// This source uses dynamic COUNT windows, beyond the current expression whitelist.
				if err == nil || !strings.Contains(err.Error(), "count 的周期参数必须是整数常量") {
					t.Fatalf("expected explicit dynamic COUNT error: %v", err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			values := EvalCustomIndicator(compiled, customTestSeries(64), -1)
			if len(values.Series) != len(result.Spec.Outputs) {
				t.Fatalf("evaluated %d of %d outputs", len(values.Series), len(result.Spec.Outputs))
			}
		})
	}
}

func BenchmarkCustomIndicator250Bars(b *testing.B) {
	specs := BuiltinCustomIndicatorTemplates()
	compiled := make([]*CompiledCustomIndicator, 0, len(specs))
	for _, spec := range specs {
		compiled = append(compiled, mustCompileCustom(b, spec))
	}
	s := customTestSeries(250)
	b.ReportAllocs()
	b.ResetTimer()
	for range b.N {
		EvalCustomIndicators(compiled, s, -1)
	}
}
