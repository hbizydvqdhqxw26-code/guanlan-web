package screener

import (
	"fmt"
	"math"
	"strconv"
	"strings"
)

// Parameters contains only the series to compute, never UI colors or pane positions.
type Parameters map[string]map[string]float64
type Lines map[string]map[string][]*float64

// Calculate evaluates the whole warm-up prefix. Callers slice only the final display.
func Calculate(s *Series, studies Parameters) (Lines, error) {
	result := Lines{}
	cache := map[string][]*float64{}
	for id, params := range studies {
		out := map[string][]*float64{}
		result[id] = out
		var err error
		add := func(key, expr string) {
			if err != nil {
				return
			}
			if cache[expr] == nil {
				var v []float64
				v, err = EvalExpr(expr, s)
				if err != nil {
					return
				}
				cache[expr] = nullableCustomValues(v)
			}
			out[key] = cache[expr]
		}
		arg := func(key string, d float64) string {
			x, ok := params[key]
			if !ok {
				x = d
			}
			if x <= 0 || x > 1000 || math.IsNaN(x) || math.IsInf(x, 0) {
				err = fmt.Errorf("参数超出范围 %s.%s", id, key)
			}
			return strconv.FormatFloat(x, 'f', -1, 64)
		}
		call := func(name string, a ...string) string { return name + "(" + strings.Join(a, ",") + ")" }
		switch id {
		case "ma", "ema", "rsi", "bias":
			defaults := map[string][]float64{"ma": {5, 10, 20, 30, 60}, "ema": {12, 26, 55, 144}, "rsi": {6, 12, 24}, "bias": {6, 12, 24}}[id]
			for i, d := range defaults {
				n := strconv.Itoa(i + 1)
				p := arg("p"+n, d)
				if id == "ma" || id == "ema" {
					add("s"+n, call(id, "close", p))
				} else {
					add(id[:1]+n, call(id, p))
				}
			}
		case "vol":
			add("vol", "volume")
			for i, d := range []float64{5, 10} {
				k := "ma" + strconv.Itoa(i+1)
				add(k, call("ma", "volume", arg(k, d)))
			}
		case "macd":
			f, b, m := arg("fast", 12), arg("slow", 26), arg("signal", 9)
			add("dif", call("macd_dif", f, b))
			add("dea", call("macd_dea", f, b, m))
			add("hist", call("macd_hist", f, b, m))
		case "kdj":
			for _, k := range []string{"k", "d", "j"} {
				add(k, call("kdj_"+k, arg("n", 9), arg("m1", 3), arg("m2", 3)))
			}
		case "boll":
			p, m := arg("period", 20), arg("mult", 2)
			add("mid", call("boll_mid", p))
			add("upper", call("boll_up", p, m))
			add("lower", call("boll_dn", p, m))
		case "vwap", "cci", "atr", "vr":
			add(id, call(id, arg("period", map[string]float64{"vwap": 20, "cci": 14, "atr": 14, "vr": 26}[id])))
		case "wr":
			add("w1", call(id, arg("p1", 10)))
			add("w2", call(id, arg("p2", 6)))
		case "dmi":
			for _, k := range []string{"pdi", "mdi", "adx"} {
				add(k, call("dmi_"+k, arg("period", 14)))
			}
		case "donchian":
			for k, v := range map[string]string{"upper": "up", "mid": "mid", "lower": "dn"} {
				add(k, call("donchian_"+v, arg("period", 20)))
			}
		case "sar":
			add(id, call(id, arg("step", .02), arg("maxStep", .2)))
		case "bbi":
			add(id, call(id, arg("p1", 3), arg("p2", 6), arg("p3", 12), arg("p4", 24)))
		case "supertrend":
			p, m := arg("period", 10), arg("mult", 3)
			add("line", call(id, p, m))
			add("direction", call("supertrend_dir", p, m))
			up, dn := make([]*float64, s.Len()), make([]*float64, s.Len())
			if err == nil {
				for i, d := range out["direction"] {
					if d != nil {
						if *d > 0 {
							up[i] = out["line"][i]
						} else {
							dn[i] = out["line"][i]
						}
					}
				}
			}
			result[id] = map[string][]*float64{"up": up, "down": dn}
		case "obv":
			add(id, "obv()")
			add("ma", call("ma", "obv()", arg("maPeriod", 30)))
		case "roc":
			r := call(id, arg("period", 12))
			add(id, r)
			add("maroc", call("ma", r, arg("maPeriod", 6)))
		case "boxZ", "tdSignal", "perfectVol", "fish": // ComputeChartSourceIndicators owns these.
		default:
			return nil, fmt.Errorf("未知指标 %s", id)
		}
		if err != nil {
			return nil, fmt.Errorf("%s: %w", id, err)
		}
	}
	return result, nil
}
