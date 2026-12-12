package screener

import "strings"

// 指标术语词源（Origin）：单一真源词典统一登记每一条词条的来源口径，
// 供选股器浮层、超级图表图例悬停与 AI/MCP 三端同源读取。
const (
	GlossaryOriginStrictSource = "strict_source" // 严格原式：与 quanti-trial 原式源码逐行同口径
	GlossaryOriginEnhanced     = "enhanced"      // 显式增强：在原式之上叠加的显式分层（如底确认/弱反抽）
	GlossaryOriginGeneric      = "generic"       // 通用技术指标：业界标准公式
	GlossaryOriginCustom       = "custom"        // 用户自定义
)

// LegendNote 单条图例说明：Label 为图例项/节点名，Tone 为语义色调，Meaning 为一行说人话的解释。
type LegendNote struct {
	Label   string `json:"label"`
	Tone    string `json:"tone,omitempty"` // up | down | accent | warn | cyan | purple | muted
	Meaning string `json:"meaning"`
}

// TermGlossary 一条术语词条：Summary 说人话总述，FormulaHint 给公式口径，LegendGuide 给图例逐项解释，Caveat 给防误读红线。
type TermGlossary struct {
	Origin      string       `json:"origin,omitempty"`
	Summary     string       `json:"summary"`
	FormulaHint string       `json:"formulaHint,omitempty"`
	LegendGuide []LegendNote `json:"legendGuide,omitempty"`
	Caveat      string       `json:"caveat,omitempty"`
}

// IndicatorGlossaryEntry 单个内置指标的术语词条。ID 与超级图表 ProStudyId 完全一致。
type IndicatorGlossaryEntry struct {
	ID       string                  `json:"id"`                 // 与 ProStudyId 完全一致：ma/ema/boll/vwap/supertrend/sar/bbi/donchian/tdSignal/boxZ/vol/macd/kdj/rsi/wr/cci/atr/obv/dmi/bias/roc/vr/perfectVol/fish
	Abbr     string                  `json:"abbr"`               // 如 PVOL / FISH / TD / BOX-Z / MA / MACD
	Name     string                  `json:"name"`               // 中文全称
	Kind     string                  `json:"kind"`               // overlay | pane
	Category string                  `json:"category"`           // trend | momentum | volume | volatility | guanlan
	Glossary TermGlossary            `json:"glossary"`           // 指标总说明
	SubTerms map[string]TermGlossary `json:"subTerms,omitempty"` // 子图例/特有名词独立解释（key 同时覆盖图表 series key 与选股字段名）
}

// cloneLegendNotes 深拷贝图例切片，防止调用方篡改内部词典。
func cloneLegendNotes(in []LegendNote) []LegendNote {
	if in == nil {
		return nil
	}
	out := make([]LegendNote, len(in))
	copy(out, in)
	return out
}

// cloneTermGlossary 深拷贝单条词条。
func cloneTermGlossary(t TermGlossary) TermGlossary {
	t.LegendGuide = cloneLegendNotes(t.LegendGuide)
	return t
}

// cloneIndicatorEntry 深拷贝单条指标词条（含子词条 map）。
func cloneIndicatorEntry(e IndicatorGlossaryEntry) IndicatorGlossaryEntry {
	e.Glossary = cloneTermGlossary(e.Glossary)
	if e.SubTerms != nil {
		m := make(map[string]TermGlossary, len(e.SubTerms))
		for k, v := range e.SubTerms {
			m[k] = cloneTermGlossary(v)
		}
		e.SubTerms = m
	}
	return e
}

// 24 个内置指标术语词典，顺序与超级图表 PRO_STUDY_CATALOG 完全一致（10 主图叠加 + 14 副图）。
var indicatorGlossaryCatalog = []IndicatorGlossaryEntry{
	// ── 10 个主图叠加 ──
	{
		ID: "ma", Abbr: "MA", Name: "MA 移动平均线", Kind: "overlay", Category: "trend",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "五条简单移动平均线（默认 5/10/20/30/60），把收盘价平滑成趋势骨架；价在线上偏多、线下偏空，多条向上发散为多头排列。",
			FormulaHint: "SMA(N)=最近 N 日收盘价之和÷N，逐日滚动窗口求和。",
		},
		SubTerms: map[string]TermGlossary{
			"s1": {Origin: GlossaryOriginGeneric, Summary: "MA1：第 1 条均线，默认 5 日。", FormulaHint: "SMA(5)"},
			"s2": {Origin: GlossaryOriginGeneric, Summary: "MA2：第 2 条均线，默认 10 日。", FormulaHint: "SMA(10)"},
			"s3": {Origin: GlossaryOriginGeneric, Summary: "MA3：第 3 条均线，默认 20 日。", FormulaHint: "SMA(20)"},
			"s4": {Origin: GlossaryOriginGeneric, Summary: "MA4：第 4 条均线，默认 30 日（默认隐藏）。", FormulaHint: "SMA(30)"},
			"s5": {Origin: GlossaryOriginGeneric, Summary: "MA5：第 5 条均线，默认 60 日。", FormulaHint: "SMA(60)"},
		},
	},
	{
		ID: "ema", Abbr: "EMA", Name: "EMA 指数移动平均", Kind: "overlay", Category: "trend",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "对近期价格赋予更高权重的平滑均线（默认 12/26/55/144），比 SMA 更快响应价格变化。",
			FormulaHint: "EMA=α×当日价+(1−α)×昨EMA，α=2/(N+1)，首值取首根收盘。",
		},
		SubTerms: map[string]TermGlossary{
			"s1": {Origin: GlossaryOriginGeneric, Summary: "EMA1：默认 12 日。", FormulaHint: "EMA(12)"},
			"s2": {Origin: GlossaryOriginGeneric, Summary: "EMA2：默认 26 日。", FormulaHint: "EMA(26)"},
			"s3": {Origin: GlossaryOriginGeneric, Summary: "EMA3：默认 55 日。", FormulaHint: "EMA(55)"},
			"s4": {Origin: GlossaryOriginGeneric, Summary: "EMA4：默认 144 日。", FormulaHint: "EMA(144)"},
		},
	},
	{
		ID: "boll", Abbr: "BOLL", Name: "BOLL 布林带", Kind: "overlay", Category: "volatility",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "N 日中轨与 ±K 倍标准差上下轨，衡量波动收口与扩张；价触上轨偏强、触下轨偏弱，收口预示变盘。",
			FormulaHint: "中轨=SMA(N,20)；上/下轨=中轨±K×N日标准差（总体标准差，K 默认 2）。",
		},
		SubTerms: map[string]TermGlossary{
			"upper": {Origin: GlossaryOriginGeneric, Summary: "上轨：中轨 +K 倍标准差，超买压力参考。", FormulaHint: "mid+K×std"},
			"mid":   {Origin: GlossaryOriginGeneric, Summary: "中轨：N 日收盘均值，趋势中枢。", FormulaHint: "SMA(20)"},
			"lower": {Origin: GlossaryOriginGeneric, Summary: "下轨：中轨 −K 倍标准差，超卖支撑参考。", FormulaHint: "mid−K×std"},
		},
	},
	{
		ID: "vwap", Abbr: "VWAP", Name: "VWAP 成交量加权均价", Kind: "overlay", Category: "volume",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "按典型价与成交量加权的滚动机构成本均线，价在线上为当日偏强、线下偏弱。",
			FormulaHint: "VWAP=Σ(典型价×量)/Σ量，典型价=(H+L+C)/3，默认滚动 20 日。",
		},
	},
	{
		ID: "supertrend", Abbr: "ST", Name: "Supertrend 超级趋势", Kind: "overlay", Category: "trend",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "基于 ATR 动态止损翻转线的多空趋势跟踪指标，价上多头轨持多、下空头轨持空。",
			FormulaHint: "基础上下轨=(H+L)/2±mult×ATR(N)；收盘跌破下轨转空、升破上轨转多。",
		},
		SubTerms: map[string]TermGlossary{
			"up":   {Origin: GlossaryOriginGeneric, Summary: "多头轨：多头状态的止损下沿。", FormulaHint: "翻转后输出 finalLower"},
			"down": {Origin: GlossaryOriginGeneric, Summary: "空头轨：空头状态的止损上沿。", FormulaHint: "翻转后输出 finalUpper"},
		},
	},
	{
		ID: "sar", Abbr: "SAR", Name: "SAR 抛物线转向", Kind: "overlay", Category: "trend",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "经典加速因子止损转向线，价格上穿 SAR 转多、下穿转空，追踪趋势反转位。",
			FormulaHint: "SAR=昨SAR+AF×(EP−昨SAR)，AF 逐步累加至上限（默认 0.02→0.2）。",
		},
	},
	{
		ID: "bbi", Abbr: "BBI", Name: "BBI 多空指标", Kind: "overlay", Category: "trend",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "四条不同周期均线加权平均而成的单线多空分水岭，价在其上偏多、其下偏空。",
			FormulaHint: "BBI=(MA3+MA6+MA12+MA24)/4。",
		},
	},
	{
		ID: "donchian", Abbr: "DC", Name: "Donchian 唐奇安通道", Kind: "overlay", Category: "volatility",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "N 日最高价上轨与最低价下轨，海龟交易法突破通道；收盘突破上轨视为趋势启动。",
			FormulaHint: "上轨=N日最高价、下轨=N日最低价、中轨=(上轨+下轨)/2。",
		},
		SubTerms: map[string]TermGlossary{
			"upper": {Origin: GlossaryOriginGeneric, Summary: "上轨：N 日最高价。", FormulaHint: "max(high, N)"},
			"mid":   {Origin: GlossaryOriginGeneric, Summary: "中轨：通道中枢。", FormulaHint: "(upper+lower)/2"},
			"lower": {Origin: GlossaryOriginGeneric, Summary: "下轨：N 日最低价。", FormulaHint: "min(low, N)"},
		},
	},
	{
		ID: "tdSignal", Abbr: "TD", Name: "顶/底信号", Kind: "overlay", Category: "guanlan",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginStrictSource,
			Summary:     "观澜原式顶底互斥锁存信号：MA5/MA10 金叉启动顶·黄K、死叉启动底·蓝K，二者互斥锁存，只在反向触发时切换；MA20 主力进攻线上叠加「底确认」与「弱反抽」分层。",
			FormulaHint: "黄K=距金叉起点 < 距死叉起点（锁存互斥）；底·蓝K=死叉后 MA5<MA10；底确认=橙转当日站上 MA20 且 MA20 上行。",
			LegendGuide: []LegendNote{
				{Label: "顶·黄K", Tone: "warn", Meaning: "MA5/MA10 金叉多头启动锁存（与底·蓝K互斥）"},
				{Label: "底·蓝K", Tone: "cyan", Meaning: "空头/寻底锁存，字段名沿用 td_orange"},
				{Label: "底确认", Tone: "up", Meaning: "橙转后站上 MA20 且 MA20 上行（增强分层）"},
				{Label: "黄转出", Tone: "accent", Meaning: "黄K 锁存解除当日，见顶/转弱提示"},
				{Label: "弱反抽", Tone: "muted", Meaning: "橙转但未站稳 MA20 上行（增强分层，默认隐藏）"},
			},
			Caveat: "顶·黄K 与 底·蓝K 互斥锁存：一旦黄K锁存，未破 5 日线前不因单日跌幅改判黄K；底确认/弱反抽为显式增强分层，非原帖锁存态，须与 MA20 上行同步看。",
		},
		SubTerms: map[string]TermGlossary{
			"yellow":        {Origin: GlossaryOriginStrictSource, Summary: "顶·黄K：MA5/MA10 金叉（或价站上 MA5 且 MA5>MA10 且 MA5 上行）启动，与底·蓝K 互斥锁存。", FormulaHint: "gold 或 (C>MA5 且 MA5>MA10 且 MA5↑)"},
			"orange":        {Origin: GlossaryOriginStrictSource, Summary: "底·蓝K：MA10 上穿 MA5 死叉启动的空头锁存，字段名沿用 td_orange。", FormulaHint: "死叉后 MA5<MA10"},
			"confirm":       {Origin: GlossaryOriginEnhanced, Summary: "底确认（显式增强）：底·蓝K 转出当日站上 MA20 且 MA20 上行才确认。", FormulaHint: "橙转 且 C>MA20 且 MA20↑"},
			"bottomConfirm": {Origin: GlossaryOriginEnhanced, Summary: "底确认（选股字段名）：同 confirm，橙转 + MA20 上。", FormulaHint: "orangeToRec 且 C>MA20 且 MA20↑"},
			"yellowOut":     {Origin: GlossaryOriginStrictSource, Summary: "黄转出：昨日顶·黄K 今日解除（锁存态被反向触发）。", FormulaHint: "昨黄 且 今非黄"},
			"weakRec":       {Origin: GlossaryOriginEnhanced, Summary: "弱反抽（显式增强）：底·蓝K 转出但未站稳 MA20 上行，仅 20 日线下反抽。", FormulaHint: "orangeToRec 且 !bottomConfirm"},
		},
	},
	{
		ID: "boxZ", Abbr: "BOX-Z", Name: "横盘突破 Z", Kind: "overlay", Category: "guanlan",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginStrictSource,
			Summary:     "观澜原式横盘突破：以前 15 日高低构成箱体，箱幅≤20% 且 5 日量比>2 放量收盘越箱顶为☆突破，叠加五线粘合<1.03 为◆共振突破，突破后冻结上轨跟踪回踩。",
			FormulaHint: "GS1=前15日最高、GS2=前15日最低、箱幅=(GS1−GS2)/GS2≤20%；5日量比=当日量/前5日均量>2；五线=MA3/5/7/13/21 最高÷最低<1.03。",
			LegendGuide: []LegendNote{
				{Label: "◆共振", Tone: "up", Meaning: "突破 + 五线粘合同时成立，最强信号"},
				{Label: "☆突破", Tone: "up", Meaning: "箱幅≤20% 且放量收盘越顶"},
				{Label: "冻结上轨", Tone: "muted", Meaning: "突破当日的箱顶基准，回踩跟踪（默认隐藏）"},
			},
			Caveat: "以收盘价严格越前 15 日最高价（GS1）为准，盘中刺穿不算；突破后冻结上轨，跌破冻结位即释放，不因回踩单日收回改判。",
		},
		SubTerms: map[string]TermGlossary{
			"gs1":               {Origin: GlossaryOriginStrictSource, Summary: "GS1：前 15 日最高价（不含当日），突破的箱顶基准。", FormulaHint: "max(high[1..15])"},
			"gs2":               {Origin: GlossaryOriginStrictSource, Summary: "GS2：前 15 日最低价（不含当日），与 GS1 构成箱体。", FormulaHint: "min(low[1..15])"},
			"boxWidthPct":       {Origin: GlossaryOriginStrictSource, Summary: "15 日箱幅：箱幅=(GS1−GS2)/GS2，≤20% 视为横盘。", FormulaHint: "(GS1−GS2)/GS2≤0.20"},
			"volRatio5":         {Origin: GlossaryOriginStrictSource, Summary: "5 日量比：当日量÷前 5 日均量，>2 视为放量。", FormulaHint: "V/前5日均量>2"},
			"tight":             {Origin: GlossaryOriginStrictSource, Summary: "五线粘合：MA3/MA5/MA7/MA13/MA21 中最高÷最低 <1.03。", FormulaHint: "max(五线)/min(五线)<1.03"},
			"breakout":          {Origin: GlossaryOriginStrictSource, Summary: "☆突破：箱幅≤20% 且收盘严格越 GS1 且 5 日量比>2。", FormulaHint: "箱幅≤20% 且 C>GS1 且 量比>2"},
			"resonance":         {Origin: GlossaryOriginStrictSource, Summary: "◆共振突破：☆突破 同时满足五线粘合<1.03。", FormulaHint: "breakout 且 五线粘合<1.03"},
			"frozen":            {Origin: GlossaryOriginStrictSource, Summary: "冻结上轨：突破当日的箱顶基准，跌破即释放，回踩跟踪。", FormulaHint: "anchor=突破时 GS1"},
			"boxz_frozen_upper": {Origin: GlossaryOriginStrictSource, Summary: "冻结上轨从突破后的下一根起显示，收盘跌破当天仍显示原值，下一根起释放。再次突破时更新基准。", FormulaHint: "上一根保留的突破时 GS1"},
		},
	},

	// ── 14 个副图指标 ──
	{
		ID: "vol", Abbr: "VOL", Name: "成交量 VOL", Kind: "pane", Category: "volume",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "随主题涨跌配色的成交量柱 + 双均量线，放量上涨偏强、放量下跌偏弱。",
			FormulaHint: "量柱=当日成交量；均量=MA(成交量, 5/10)。",
		},
		SubTerms: map[string]TermGlossary{
			"ma1": {Origin: GlossaryOriginGeneric, Summary: "均量1：5 日均量线。", FormulaHint: "MA(volume, 5)"},
			"ma2": {Origin: GlossaryOriginGeneric, Summary: "均量2：10 日均量线。", FormulaHint: "MA(volume, 10)"},
		},
	},
	{
		ID: "macd", Abbr: "MACD", Name: "MACD 指数平滑异同", Kind: "pane", Category: "momentum",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "国内口径 DIF / DEA 与 2×(DIF−DEA) 红绿动能柱，金叉偏多、死叉偏空。",
			FormulaHint: "DIF=EMA12−EMA26；DEA=EMA(DIF,9)；柱=2×(DIF−DEA)。",
		},
		SubTerms: map[string]TermGlossary{
			"hist": {Origin: GlossaryOriginGeneric, Summary: "MACD柱：2×(DIF−DEA)，红涨绿跌动能。", FormulaHint: "2×(DIF−DEA)"},
			"dif":  {Origin: GlossaryOriginGeneric, Summary: "DIF：快线 EMA12−EMA26。", FormulaHint: "EMA12−EMA26"},
			"dea":  {Origin: GlossaryOriginGeneric, Summary: "DEA：DIF 的 9 日平滑。", FormulaHint: "EMA(DIF, 9)"},
		},
	},
	{
		ID: "kdj", Abbr: "KDJ", Name: "KDJ 随机指标", Kind: "pane", Category: "momentum",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "随机摆动指标 K / D / J 附 20 / 80 超买超卖参考线，金叉偏多、死叉偏空。",
			FormulaHint: "RSV=(C−N日低)/(N日高−N日低)×100；K=2/3×昨K+1/3×RSV；D=2/3×昨D+1/3×K；J=3K−2D。",
		},
		SubTerms: map[string]TermGlossary{
			"k": {Origin: GlossaryOriginGeneric, Summary: "K：快速随机线。", FormulaHint: "(m1−1)/m1×昨K+RSV/m1"},
			"d": {Origin: GlossaryOriginGeneric, Summary: "D：K 的平滑线。", FormulaHint: "(m2−1)/m2×昨D+K/m2"},
			"j": {Origin: GlossaryOriginGeneric, Summary: "J：K/D 的放大摆动。", FormulaHint: "3K−2D"},
		},
	},
	{
		ID: "rsi", Abbr: "RSI", Name: "RSI 相对强弱指数", Kind: "pane", Category: "momentum",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "三周期强弱震荡线（默认 6/12/24），附 30 / 70 警戒线，>70 偏超买、<30 偏超卖。",
			FormulaHint: "RSI=100−100/(1+平均涨幅/平均跌幅)，Wilder 平滑。",
		},
		SubTerms: map[string]TermGlossary{
			"r1": {Origin: GlossaryOriginGeneric, Summary: "RSI1：短周期，默认 6。", FormulaHint: "RSI(6)"},
			"r2": {Origin: GlossaryOriginGeneric, Summary: "RSI2：中周期，默认 12。", FormulaHint: "RSI(12)"},
			"r3": {Origin: GlossaryOriginGeneric, Summary: "RSI3：长周期，默认 24。", FormulaHint: "RSI(24)"},
		},
	},
	{
		ID: "wr", Abbr: "WR", Name: "WR 威廉指标", Kind: "pane", Category: "momentum",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "衡量收盘价在近期高低区间中的超买/超卖位置（0~-100），<−80 超卖、>−20 超买。",
			FormulaHint: "WR=−(N日高−C)/(N日高−N日低)×100。",
		},
		SubTerms: map[string]TermGlossary{
			"w1": {Origin: GlossaryOriginGeneric, Summary: "WR1：周期1，默认 10。", FormulaHint: "WR(10)"},
			"w2": {Origin: GlossaryOriginGeneric, Summary: "WR2：周期2，默认 6。", FormulaHint: "WR(6)"},
		},
	},
	{
		ID: "cci", Abbr: "CCI", Name: "CCI 顺势指标", Kind: "pane", Category: "momentum",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "典型价偏离均值的常态分布震荡，±100 突破信号，常用于超买超卖与趋势强度。",
			FormulaHint: "CCI=(典型价−SMA)/(0.015×平均绝对偏差)，典型价=(H+L+C)/3。",
		},
	},
	{
		ID: "atr", Abbr: "ATR", Name: "ATR 真实波幅", Kind: "pane", Category: "volatility",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "衡量单根 K 线真实波动幅度，常用于止损与仓位测算，值越大波动越剧烈。",
			FormulaHint: "TR=max(H−L, |H−昨收|, |L−昨收|)；ATR=TR 的 Wilder 平滑。",
		},
	},
	{
		ID: "obv", Abbr: "OBV", Name: "OBV 能量潮", Kind: "pane", Category: "volume",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "按涨跌方向累计成交量，配合均线识别量价背离；价升量不跟预示动能衰减。",
			FormulaHint: "OBV=昨OBV+（收涨 +量 / 收跌 −量 / 平盘 +0）。",
		},
		SubTerms: map[string]TermGlossary{
			"ma": {Origin: GlossaryOriginGeneric, Summary: "MAOBV：OBV 的均线，辅助判断量价背离。", FormulaHint: "MA(OBV, 30)"},
		},
	},
	{
		ID: "dmi", Abbr: "DMI", Name: "DMI / ADX 动向指标", Kind: "pane", Category: "trend",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "+DI / -DI 多空力量与 ADX 趋势强度，ADX>25 视为强趋势（不分方向）。",
			FormulaHint: "+DI=100×平滑(+DM)/TR；-DI=100×平滑(−DM)/TR；ADX=DX 的 Wilder 平滑。",
		},
		SubTerms: map[string]TermGlossary{
			"pdi": {Origin: GlossaryOriginGeneric, Summary: "+DI：多头方向力量。", FormulaHint: "100×+DM/TR"},
			"mdi": {Origin: GlossaryOriginGeneric, Summary: "-DI：空头方向力量。", FormulaHint: "100×−DM/TR"},
			"adx": {Origin: GlossaryOriginGeneric, Summary: "ADX：趋势强度，>25 为强趋势。", FormulaHint: "DX 平滑"},
		},
	},
	{
		ID: "bias", Abbr: "BIAS", Name: "BIAS 乖离率", Kind: "pane", Category: "momentum",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "收盘价偏离均线的百分比，捕捉短线超涨超跌回归。",
			FormulaHint: "BIAS=(C−MA(N))/MA(N)×100。",
		},
		SubTerms: map[string]TermGlossary{
			"b1": {Origin: GlossaryOriginGeneric, Summary: "BIAS1：短，默认 6。", FormulaHint: "BIAS(6)"},
			"b2": {Origin: GlossaryOriginGeneric, Summary: "BIAS2：中，默认 12。", FormulaHint: "BIAS(12)"},
			"b3": {Origin: GlossaryOriginGeneric, Summary: "BIAS3：长，默认 24。", FormulaHint: "BIAS(24)"},
		},
	},
	{
		ID: "roc", Abbr: "ROC", Name: "ROC 变动率指标", Kind: "pane", Category: "momentum",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "N 日价格动量变化率及平滑均线，>0 动量向上、<0 向下。",
			FormulaHint: "ROC=(C−C[N])/C[N]×100；MAROC=MA(ROC, maPeriod)。",
		},
		SubTerms: map[string]TermGlossary{
			"maroc": {Origin: GlossaryOriginGeneric, Summary: "MAROC：ROC 的平滑均线。", FormulaHint: "MA(ROC, 6)"},
		},
	},
	{
		ID: "vr", Abbr: "VR", Name: "VR 成交量比率", Kind: "pane", Category: "volume",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginGeneric,
			Summary:     "上涨日与下跌日成交量比值，<70 低迷吸筹、>160 活跃。",
			FormulaHint: "VR=(上涨量+0.5×平盘量)/(下跌量+0.5×平盘量)×100。",
		},
	},
	{
		ID: "perfectVol", Abbr: "PVOL", Name: "完美量能 + WMA5堆量", Kind: "pane", Category: "guanlan",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginStrictSource,
			Summary:     "观澜原式量能：红绿量柱标注倍量/假阴/放量阴等事件，柱顶叠加「250 日量王/AMO新高」，独立倍数轴绘制 WMA5 连续堆量曲线（2.0× 以上区分上行与退坡）。",
			FormulaHint: "WMA5=Σ(近5日成交额×[1,2,3,4,5]/15)÷250日均额；二倍量=量/昨量≥1.9、五倍量≥5、缩倍量<0.55；250 日量王=成交额近 250 日新高且额比≥2且量比5>3。",
			LegendGuide: []LegendNote{
				{Label: "量能柱", Tone: "up", Meaning: "二倍量/五倍量涨跌、缩倍量、假阴真阳、放量阴线、黄K放量阴线"},
				{Label: "WMA5堆量", Tone: "accent", Meaning: "加权堆量倍数曲线，2.0× 以上上行实线、退坡虚线"},
				{Label: "250 日量王", Tone: "warn", Meaning: "成交额近 250 日新高 + 额比≥2 + 量比5>3"},
				{Label: "AMO新高", Tone: "cyan", Meaning: "成交额突破前 200 日新高"},
			},
			Caveat: "换手标签用无限售流通换手，与自由流通「换手Z」口径不同，不可混用；WMA5 堆量需满 250 根（250 日均额）才出值，缺成交额基准或未满窗不出堆量；倍量分档不依赖均价列。",
		},
		SubTerms: map[string]TermGlossary{
			"bars":       {Origin: GlossaryOriginStrictSource, Summary: "量能柱：二倍量(≥1.9)、五倍量(≥5)、缩倍量(<0.55)、假阴真阳、放量阴线、黄K放量阴线逐级配色。", FormulaHint: "量/昨量 分档 + 收 vs 开/昨收"},
			"wma5":       {Origin: GlossaryOriginStrictSource, Summary: "WMA5堆量：Σ(近5日成交额×[1,2,3,4,5]/15)÷250日均额，2.0× 以上上行实线、退坡虚线。", FormulaHint: "wsum/base250，wsum=Σamount[k]×[1..5]/15"},
			"heap_wma5":  {Origin: GlossaryOriginStrictSource, Summary: "WMA5堆量（选股字段名 heapWma5）：同 wma5，满 250 根才出值。", FormulaHint: "heapWma5>2 为堆量"},
			"liangWang":  {Origin: GlossaryOriginStrictSource, Summary: "250 日量王：当日成交额达近 250 日新高（允许并列），且额比前日≥2、5 日量比>3；不足 250 日为预热，窗口缺口为缺失。", FormulaHint: "A≥max(近250日成交额) 且 额比≥2 且 量比5>3"},
			"amoNewHigh": {Origin: GlossaryOriginStrictSource, Summary: "AMO新高：当日成交额超过前 200 日最大成交额。", FormulaHint: "A>A昨 且 A>max(A[1..200])"},
			"v5_up":      {Origin: GlossaryOriginStrictSource, Summary: "五倍量涨：成交量至少为前日的五倍，收盘高于前收，且无假阴真阳信号。", FormulaHint: "V/昨量≥5 且 C>昨收，排除假阴真阳"},
			"v5_dn":      {Origin: GlossaryOriginStrictSource, Summary: "五倍量跌：成交量至少为前日的五倍，收盘低于前收。", FormulaHint: "V/昨量≥5 且 C<昨收"},
			"shrink":     {Origin: GlossaryOriginStrictSource, Summary: "缩倍量：成交量低于前日的 55%，排除假阴真阳和放量阴线。", FormulaHint: "V/昨量<0.55"},
			"vol_yin_y":  {Origin: GlossaryOriginStrictSource, Summary: "黄K放量阴线：黄K锁存期间成交量高于前日，收盘低于前收。", FormulaHint: "黄K 且 V>昨量 且 C<昨收"},
		},
	},
	{
		ID: "fish", Abbr: "FISH", Name: "捕捞季节", Kind: "pane", Category: "guanlan",
		Glossary: TermGlossary{
			Origin:      GlossaryOriginStrictSource,
			Summary:     "观澜原式捕捞季节：三次 EMA(3) 平滑的动量柱 XYS0 及 2 日快线 XYS1、3 日慢线 XYS2 金叉死叉；CYS13 成本偏离>5 时按 13 日换手四档叠柱（大鱼）。",
			FormulaHint: "XYS0=(EMA³((2C+H+L)/3) 环比−1)×100；XYS1=MA(XYS0,2)、XYS2=MA(XYS0,3)；CYS13=(C/13日量加权成本−1)×100；XYSHSL=EMA(换手,13)。",
			LegendGuide: []LegendNote{
				{Label: "动量柱 XYS0", Tone: "up", Meaning: "三次 EMA 平滑价格动量的日环比"},
				{Label: "XYS1", Tone: "accent", Meaning: "2 日快线"},
				{Label: "XYS2", Tone: "purple", Meaning: "3 日慢线，金叉/死叉看 XYS1 与 XYS2 交叉"},
				{Label: "四档叠柱", Tone: "cyan", Meaning: "CYS13>5 下按换手 1.8/2.1/3.8/6.1 叠 0.5/1/1.5/2"},
			},
			Caveat: "四色量柱仅 CYS13>5 时亮；低换手蓝筹换手长期<1.8，大鱼天然不亮，不可据此判弱势；XYSHSL 用换手率累计，非日线周期下防累计换手误报。",
		},
		SubTerms: map[string]TermGlossary{
			"xys0":   {Origin: GlossaryOriginStrictSource, Summary: "动量柱 XYS0：三次 EMA(3) 平滑的 (2C+H+L)/3 逐日环比%。", FormulaHint: "(今/昨−1)×100"},
			"xys1":   {Origin: GlossaryOriginStrictSource, Summary: "XYS1：XYS0 的 2 日快线（MA2）。", FormulaHint: "MA(XYS0, 2)"},
			"xys2":   {Origin: GlossaryOriginStrictSource, Summary: "XYS2：XYS0 的 3 日慢线（MA3）。", FormulaHint: "MA(XYS0, 3)"},
			"cys13":  {Origin: GlossaryOriginStrictSource, Summary: "CYS13：13 日量加权成本偏离%，(收盘/13日量加权成本−1)×100。", FormulaHint: "成本=EMA(均价×量,13)/EMA(量,13)"},
			"xyshsl": {Origin: GlossaryOriginStrictSource, Summary: "XYSHSL 四色量柱：13 日换手 EMA，CYS13>5 时按 >1.8/2.1/3.8/6.1 分四档叠柱 0.5/1/1.5/2。", FormulaHint: "EMA(换手, 13)"},
			"tier":   {Origin: GlossaryOriginStrictSource, Summary: "四档叠柱：蓝柱(>1.8)/青柱(>2.1)/大鱼(>3.8)/绿柱(>6.1)。", FormulaHint: "fishLevel 1/2/3/4"},
			"gold": {
				Origin:      GlossaryOriginEnhanced,
				Summary:     "有效金叉：① XYS1−XYS2≤0 时进入待确认，缺测则重置。② 开口差在 0 至 0.02 之间时继续等待，首次达到 0.02 时只判定一次。③ XYS1 较上一根上升至少 0.05 且 XYS0 上升至少 0.10。④ 收盘高于上一根收盘或当日开盘。",
				FormulaHint: "fish_gold > 0",
				Caveat:      "当前或上一根的动量与确认价格缺测时，信号为未知。",
			},
		},
	},
}

// indicatorGlossaryByID 按 ID 索引（内部只读，外部查询一律返回深拷贝）。
var indicatorGlossaryByID = func() map[string]IndicatorGlossaryEntry {
	m := make(map[string]IndicatorGlossaryEntry, len(indicatorGlossaryCatalog))
	for _, e := range indicatorGlossaryCatalog {
		m[e.ID] = e
	}
	return m
}()

// termGlossaryIndex 全局术语查询索引：覆盖指标 ID、缩写（大小写）与子术语 key（裸 key 与 <abbr>_<key> 复合 key）。
var termGlossaryIndex = func() map[string]TermGlossary {
	m := make(map[string]TermGlossary, 256)
	register := func(k string, v TermGlossary) {
		if k == "" {
			return
		}
		if _, exists := m[k]; !exists {
			m[k] = v
		}
	}
	for _, e := range indicatorGlossaryCatalog {
		register(e.ID, e.Glossary)
		register(e.Abbr, e.Glossary)
		abbrLower := strings.ToLower(e.Abbr)
		if abbrLower != e.Abbr {
			register(abbrLower, e.Glossary)
		}
		for k, v := range e.SubTerms {
			register(k, v)
			register(e.ID+"_"+k, v)
			if abbrLower != "" {
				register(abbrLower+"_"+k, v)
			}
		}
	}
	// Public field IDs keep snake_case even where the chart subterm uses camelCase.
	for alias, key := range map[string]string{
		"td_bottom_confirm": "td_bottomConfirm", "td_weak_rec": "td_weakRec",
		"td_yellow_out": "td_yellowOut", "pvol_liang_wang": "pvol_liangWang",
		"pvol_amo_new_high": "pvol_amoNewHigh",
	} {
		m[alias] = m[key]
	}
	return m
}()

// IndicatorGlossary 返回全部 24 个内置指标的深拷贝切片，顺序与超级图表 PRO_STUDY_CATALOG 一致。
func IndicatorGlossary() []IndicatorGlossaryEntry {
	out := make([]IndicatorGlossaryEntry, len(indicatorGlossaryCatalog))
	for i, e := range indicatorGlossaryCatalog {
		out[i] = cloneIndicatorEntry(e)
	}
	return out
}

// IndicatorGlossaryByID 按指标 ID 返回单条词条深拷贝。
func IndicatorGlossaryByID(id string) (IndicatorGlossaryEntry, bool) {
	e, ok := indicatorGlossaryByID[strings.TrimSpace(id)]
	if !ok {
		return IndicatorGlossaryEntry{}, false
	}
	return cloneIndicatorEntry(e), true
}

// TermGlossaryLookup 按指标 ID、缩写（如 PVOL/FISH/TD/BOX-Z/MA/MACD）或子术语 key
// （如 xys1/xys2/wma5/cys13/xyshsl/bottomConfirm/pvol_heap_wma5/fish_xys1）
// 返回对应词条深拷贝。
func TermGlossaryLookup(key string) (TermGlossary, bool) {
	v, ok := termGlossaryIndex[strings.TrimSpace(key)]
	if !ok {
		return TermGlossary{}, false
	}
	return cloneTermGlossary(v), true
}
