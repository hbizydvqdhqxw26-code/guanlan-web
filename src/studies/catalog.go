package screener

import "strings"

// 字段域（6 大域，全量统一登记，前端面板与 AI/MCP 同源消费）。
const (
	DomainQuoteValuation   = "quote_valuation"
	DomainFinancials       = "financials"
	DomainCapitalChips     = "capital_chips"
	DomainTechnicalPattern = "technical_pattern"
	DomainSentimentPool    = "sentiment_pool"
	DomainBasicEvents      = "basic_events"
)

// 字段更新频率（Cadence）。
const (
	CadenceRealtime  = "realtime"
	CadenceDaily     = "daily"
	CadenceQuarterly = "quarterly"
	CadenceEvent     = "event"
)

// 历史回放语义（HistoryMode）：严格防止未来函数穿越。
const (
	HistoryPointInTime  = "point_in_time"
	HistorySnapshotOnly = "snapshot_only"
)

// 字段落地状态（Status）：ready = 本期已接入可求值；planned = M4 Batch 2 预留契约槽。
const (
	FieldStatusReady   = "ready"
	FieldStatusPlanned = "planned"
)

// 关联数据集标识（按需懒加载键）。
const (
	DatasetQuotes         = "quotes.market"
	DatasetTDXDaily       = "tdx.daily"
	DatasetPools          = "pools.snapshot"
	DatasetLHB            = "lhb.daily"
	DatasetMoneyFlowSina  = "moneyflow.sina"
	DatasetFinancials     = "financials.snapshot"
	DatasetConcepts       = "concepts.daily"
	DatasetConstituents   = "constituents.daily"
	DatasetMargin         = "margin.daily"
	DatasetNorthbound     = "northbound.snapshot"
	DatasetEventsForecast = "events.forecast"
	DatasetEventsUnlock   = "events.unlock"
	DatasetEventsReduce   = "events.reduce"
	DatasetEventsBuyback  = "events.buyback"
	DatasetEventsPledge   = "events.pledge"
	DatasetEventsSurvey   = "events.survey"
	DatasetHotRank        = "hotrank.snapshot"
	DatasetValuation      = "valuation.daily"
	DatasetEventsPlanned  = "events.planned"
)

// MainFlowCoverageNote applies when the selected quote feed lacks Eastmoney's main-flow fields.
const MainFlowCoverageNote = "当前行情来源未覆盖部分主力净额或主力净占比，缺失值按未知处理"

// FieldBucket 语义分档快选（如 小盘 <50亿、活跃换手 5%~15%），供前端弹窗快选与 AI 映射共用。
type FieldBucket struct {
	Label  string `json:"label"`
	Op     string `json:"op"`
	Value  any    `json:"value,omitempty"`
	Value2 any    `json:"value2,omitempty"`
}

// FieldDef 选股器全市场统一字段契约（人机同源单一真源）。
type FieldDef struct {
	ID           string        `json:"id"`
	Label        string        `json:"label"`
	Domain       string        `json:"domain"`
	Category     string        `json:"category"`
	Kind         string        `json:"kind"` // number | enum | bool | text | time | expr
	Unit         string        `json:"unit,omitempty"`
	ScaleHint    string        `json:"scaleHint,omitempty"` // raw | pct | yi | wan | time
	Ops          []string      `json:"ops"`
	EnumOptions  []string      `json:"enumOptions,omitempty"`
	Presets      []FieldBucket `json:"presets,omitempty"`
	Cadence      string        `json:"cadence"`
	HistoryMode  string        `json:"historyMode"`
	Dataset      string        `json:"dataset"`
	ExprIdent    string        `json:"exprIdent,omitempty"`
	Status       string        `json:"status"` // ready | planned
	Layer        string        `json:"layer"`  // 兼容既有层标记：L1 | L1_pool | L2 | L3
	ChartOverlay string        `json:"chartOverlay,omitempty"`
	ChartPane    string        `json:"chartPane,omitempty"` // 对应超级图表副图 study ID（如 perfectVol / fish / macd / kdj / rsi / wr / cci / atr / obv / dmi / bias / roc / vr / vol）
	Glossary     *TermGlossary `json:"glossary,omitempty"`  // 单真源术语解释（从 glossary.go 自动派生/挂载）
	Histogram    bool          `json:"histogram,omitempty"`
}

var (
	numOps      = []string{">=", "<=", ">", "<", "between"}
	intOps      = []string{">=", "<=", "==", ">", "<", "between"}
	boolOps     = []string{"=="}
	enumOps     = []string{"in", "==", "!="}
	textOps     = []string{"contains", "not_contains", "=="}
	timeOps     = []string{"<=", ">=", "between"}
	exprOnlyOps = []string{"eval"}
)

var fieldCatalog = []FieldDef{
	// ==================== 1. 行情与估值 (quote_valuation) ====================
	{
		ID: "change_pct", Label: "涨跌幅", Domain: DomainQuoteValuation, Category: "实时量价",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "强势上涨 ≥5%", Op: ">=", Value: 5.0},
			{Label: "温和上涨 2%~6%", Op: "between", Value: 2.0, Value2: 6.0},
			{Label: "回调下跌 ≤-3%", Op: "<=", Value: -3.0},
		},
		Cadence: CadenceRealtime, HistoryMode: HistoryPointInTime, Dataset: DatasetQuotes,
		ExprIdent: "pct", Status: FieldStatusReady, Layer: "L1", Histogram: true,
	},
	{
		ID: "price", Label: "现价", Domain: DomainQuoteValuation, Category: "实时量价",
		Kind: "number", Unit: "元", ScaleHint: "raw", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "低价股 ≤10元", Op: "<=", Value: 10.0},
			{Label: "中价股 10~50元", Op: "between", Value: 10.0, Value2: 50.0},
			{Label: "高价股 ≥50元", Op: ">=", Value: 50.0},
		},
		Cadence: CadenceRealtime, HistoryMode: HistoryPointInTime, Dataset: DatasetQuotes,
		ExprIdent: "close", Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "amplitude", Label: "振幅", Domain: DomainQuoteValuation, Category: "实时量价",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "低波窄幅 ≤3%", Op: "<=", Value: 3.0},
			{Label: "高波震荡 ≥7%", Op: ">=", Value: 7.0},
		},
		Cadence: CadenceRealtime, HistoryMode: HistoryPointInTime, Dataset: DatasetQuotes,
		ExprIdent: "amplitude", Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "turnover", Label: "换手率", Domain: DomainQuoteValuation, Category: "实时量价",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "温和活跃 3%~8%", Op: "between", Value: 3.0, Value2: 8.0},
			{Label: "高换手 8%~20%", Op: "between", Value: 8.0, Value2: 20.0},
			{Label: "爆量换手 ≥20%", Op: ">=", Value: 20.0},
		},
		Cadence: CadenceRealtime, HistoryMode: HistoryPointInTime, Dataset: DatasetQuotes,
		ExprIdent: "turnover", Status: FieldStatusReady, Layer: "L1", Histogram: true,
	},
	{
		ID: "volume_ratio", Label: "量比", Domain: DomainQuoteValuation, Category: "实时量价",
		Kind: "number", Unit: "倍", ScaleHint: "raw", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "温和放量 ≥1.5倍", Op: ">=", Value: 1.5},
			{Label: "明显放量 ≥2.5倍", Op: ">=", Value: 2.5},
			{Label: "缩量 ≤0.7倍", Op: "<=", Value: 0.7},
		},
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetQuotes,
		ExprIdent: "volume_ratio", Status: FieldStatusReady, Layer: "L1", Histogram: true,
	},
	{
		ID: "speed", Label: "5分钟涨速", Domain: DomainQuoteValuation, Category: "实时量价",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "急拉 ≥2%", Op: ">=", Value: 2.0},
			{Label: "急跌 ≤-2%", Op: "<=", Value: -2.0},
		},
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetQuotes,
		ExprIdent: "speed", Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "volume", Label: "成交量", Domain: DomainQuoteValuation, Category: "实时量价",
		Kind: "number", Unit: "手", ScaleHint: "raw", Ops: numOps,
		Cadence: CadenceRealtime, HistoryMode: HistoryPointInTime, Dataset: DatasetQuotes,
		ExprIdent: "volume", Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "vwap", Label: "当日成交均价", Domain: DomainQuoteValuation, Category: "实时量价",
		Kind: "number", Unit: "元（未复权）", ScaleHint: "raw", Ops: numOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "vwap", Status: FieldStatusReady, Layer: "L1",
		Glossary: &TermGlossary{Origin: GlossaryOriginGeneric, Summary: "当日成交额除以成交股数；不是累计 VWAP 指标。可用 REF(VWAP, 1) 读取前一交易日。",
			FormulaHint: "amount / (volume * 100)；须在未复权 [0.98*low, 1.02*high] 内，缺值或零成交量为未知"},
	},
	{
		ID: "amount", Label: "成交额", Domain: DomainQuoteValuation, Category: "规模资金",
		Kind: "number", Unit: "元", ScaleHint: "yi", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "活跃 ≥3亿", Op: ">=", Value: 3e8},
			{Label: "大成交 ≥10亿", Op: ">=", Value: 1e9},
			{Label: "核心容量 ≥30亿", Op: ">=", Value: 3e9},
		},
		Cadence: CadenceRealtime, HistoryMode: HistoryPointInTime, Dataset: DatasetQuotes,
		ExprIdent: "amount", Status: FieldStatusReady, Layer: "L1", Histogram: true,
	},
	{
		ID: "float_mv", Label: "流通市值", Domain: DomainQuoteValuation, Category: "规模资金",
		Kind: "number", Unit: "元", ScaleHint: "yi", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "微盘 <30亿", Op: "<=", Value: 3e9},
			{Label: "小盘 30~100亿", Op: "between", Value: 3e9, Value2: 1e10},
			{Label: "中盘 100~500亿", Op: "between", Value: 1e10, Value2: 5e10},
			{Label: "大盘 ≥500亿", Op: ">=", Value: 5e10},
		},
		Cadence: CadenceRealtime, HistoryMode: HistoryPointInTime, Dataset: DatasetQuotes,
		ExprIdent: "float_mv", Status: FieldStatusReady, Layer: "L1", Histogram: true,
	},
	{
		ID: "total_mv", Label: "总市值", Domain: DomainQuoteValuation, Category: "规模资金",
		Kind: "number", Unit: "元", ScaleHint: "yi", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "小市值 <50亿", Op: "<=", Value: 5e9},
			{Label: "中市值 50~300亿", Op: "between", Value: 5e9, Value2: 3e10},
			{Label: "权重 ≥500亿", Op: ">=", Value: 5e10},
		},
		Cadence: CadenceRealtime, HistoryMode: HistoryPointInTime, Dataset: DatasetQuotes,
		ExprIdent: "total_mv", Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "pe_ttm", Label: "市盈率(TTM)", Domain: DomainQuoteValuation, Category: "估值指标",
		Kind: "number", Unit: "倍", ScaleHint: "raw", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "低估值 0~20倍", Op: "between", Value: 0.0, Value2: 20.0},
			{Label: "合理估值 0~35倍", Op: "between", Value: 0.0, Value2: 35.0},
			{Label: "亏损股 <0", Op: "<", Value: 0.0},
		},
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetQuotes,
		ExprIdent: "pe_ttm", Status: FieldStatusReady, Layer: "L1", Histogram: true,
	},
	{
		ID: "pe_static", Label: "静态市盈率", Domain: DomainQuoteValuation, Category: "估值指标",
		Kind: "number", Unit: "倍", ScaleHint: "raw", Ops: numOps,
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetQuotes,
		ExprIdent: "pe_static", Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "pb", Label: "市净率(PB)", Domain: DomainQuoteValuation, Category: "估值指标",
		Kind: "number", Unit: "倍", ScaleHint: "raw", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "破净 <1倍", Op: "<", Value: 1.0},
			{Label: "低PB 0~2倍", Op: "between", Value: 0.0, Value2: 2.0},
			{Label: "稳健 0~5倍", Op: "between", Value: 0.0, Value2: 5.0},
		},
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetQuotes,
		ExprIdent: "pb", Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "limit_up_dist_pct", Label: "距涨停空间", Domain: DomainQuoteValuation, Category: "实时量价",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "逼近涨停 ≤2%", Op: "<=", Value: 2.0},
			{Label: "冲刺区间 0.5%~4%", Op: "between", Value: 0.5, Value2: 4.0},
		},
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetQuotes,
		Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "pct_5d", Label: "5日涨跌幅", Domain: DomainQuoteValuation, Category: "阶段涨跌",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "短期强势 ≥10%", Op: ">=", Value: 10.0},
			{Label: "短期回调 ≤-5%", Op: "<=", Value: -5.0},
		},
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "pct_5d", Status: FieldStatusReady, Layer: "L2",
	},
	{
		ID: "pct_10d", Label: "10日涨跌幅", Domain: DomainQuoteValuation, Category: "阶段涨跌",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "pct_10d", Status: FieldStatusReady, Layer: "L2",
	},
	{
		ID: "pct_20d", Label: "20日涨跌幅", Domain: DomainQuoteValuation, Category: "阶段涨跌",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "月线走强 ≥15%", Op: ">=", Value: 15.0},
			{Label: "月线横盘 -5%~10%", Op: "between", Value: -5.0, Value2: 10.0},
			{Label: "超跌 ≤-15%", Op: "<=", Value: -15.0},
		},
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "pct_20d", Status: FieldStatusReady, Layer: "L2",
	},
	{
		ID: "pct_60d", Label: "60日涨跌幅", Domain: DomainQuoteValuation, Category: "阶段涨跌",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "pct_60d", Status: FieldStatusReady, Layer: "L2",
	},
	{
		ID: "pct_120d", Label: "120日涨跌幅", Domain: DomainQuoteValuation, Category: "阶段涨跌",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		Status: FieldStatusReady, Layer: "L2",
	},
	{
		ID: "pct_250d", Label: "250日涨跌幅", Domain: DomainQuoteValuation, Category: "阶段涨跌",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		Status: FieldStatusReady, Layer: "L2",
	},
	{
		ID: "pos_60d", Label: "60日价格分位", Domain: DomainQuoteValuation, Category: "阶段涨跌",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "底部低位 ≤25%", Op: "<=", Value: 25.0},
			{Label: "中枢区间 30%~70%", Op: "between", Value: 30.0, Value2: 70.0},
			{Label: "高位强势 ≥80%", Op: ">=", Value: 80.0},
		},
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		Status: FieldStatusReady, Layer: "L2",
	},

	// ==================== 2. 财务与基本面 (financials) ====================
	{
		ID: "roe", Label: "加权ROE", Domain: DomainFinancials, Category: "盈利能力",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "优质 ≥10%", Op: ">=", Value: 10.0},
			{Label: "高ROE ≥15%", Op: ">=", Value: 15.0},
		},
		Cadence: CadenceQuarterly, HistoryMode: HistorySnapshotOnly, Dataset: DatasetFinancials,
		ExprIdent: "roe", Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "revenue", Label: "营业总收入", Domain: DomainFinancials, Category: "成长规模",
		Kind: "number", Unit: "元", ScaleHint: "yi", Ops: numOps,
		Cadence: CadenceQuarterly, HistoryMode: HistorySnapshotOnly, Dataset: DatasetFinancials,
		Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "revenue_yoy", Label: "营收同比增长", Domain: DomainFinancials, Category: "成长规模",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "正增长 ≥0%", Op: ">=", Value: 0.0},
			{Label: "高成长 ≥20%", Op: ">=", Value: 20.0},
			{Label: "爆发 ≥50%", Op: ">=", Value: 50.0},
		},
		Cadence: CadenceQuarterly, HistoryMode: HistorySnapshotOnly, Dataset: DatasetFinancials,
		ExprIdent: "revenue_yoy", Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "revenue_qoq", Label: "营收环比增长", Domain: DomainFinancials, Category: "成长规模",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Cadence: CadenceQuarterly, HistoryMode: HistorySnapshotOnly, Dataset: DatasetFinancials,
		Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "net_profit", Label: "归母净利润", Domain: DomainFinancials, Category: "盈利能力",
		Kind: "number", Unit: "元", ScaleHint: "yi", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "盈利 >0", Op: ">", Value: 0.0},
			{Label: "利润 ≥1亿", Op: ">=", Value: 1e8},
		},
		Cadence: CadenceQuarterly, HistoryMode: HistorySnapshotOnly, Dataset: DatasetFinancials,
		Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "profit_yoy", Label: "净利同比增长", Domain: DomainFinancials, Category: "成长规模",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "正增长 ≥0%", Op: ">=", Value: 0.0},
			{Label: "业绩高增 ≥30%", Op: ">=", Value: 30.0},
			{Label: "翻倍增长 ≥100%", Op: ">=", Value: 100.0},
		},
		Cadence: CadenceQuarterly, HistoryMode: HistorySnapshotOnly, Dataset: DatasetFinancials,
		ExprIdent: "profit_yoy", Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "profit_qoq", Label: "净利环比增长", Domain: DomainFinancials, Category: "成长规模",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Cadence: CadenceQuarterly, HistoryMode: HistorySnapshotOnly, Dataset: DatasetFinancials,
		Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "gross_margin", Label: "销售毛利率", Domain: DomainFinancials, Category: "盈利能力",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "高毛利 ≥30%", Op: ">=", Value: 30.0},
			{Label: "超高毛利 ≥50%", Op: ">=", Value: 50.0},
		},
		Cadence: CadenceQuarterly, HistoryMode: HistorySnapshotOnly, Dataset: DatasetFinancials,
		ExprIdent: "gross_margin", Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "eps", Label: "每股收益(EPS)", Domain: DomainFinancials, Category: "盈利能力",
		Kind: "number", Unit: "元", ScaleHint: "raw", Ops: numOps,
		Cadence: CadenceQuarterly, HistoryMode: HistorySnapshotOnly, Dataset: DatasetFinancials,
		Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "bps", Label: "每股净资产(BPS)", Domain: DomainFinancials, Category: "盈利能力",
		Kind: "number", Unit: "元", ScaleHint: "raw", Ops: numOps,
		Cadence: CadenceQuarterly, HistoryMode: HistorySnapshotOnly, Dataset: DatasetFinancials,
		Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "op_cash_per_share", Label: "每股经营现金流", Domain: DomainFinancials, Category: "盈利能力",
		Kind: "number", Unit: "元", ScaleHint: "raw", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "现金流为正 >0", Op: ">", Value: 0.0},
		},
		Cadence: CadenceQuarterly, HistoryMode: HistorySnapshotOnly, Dataset: DatasetFinancials,
		Status: FieldStatusReady, Layer: "L1",
	},

	// ==================== 3. 资金与筹码 (capital_chips) ====================
	{
		ID: "main_net", Label: "主力净额", Domain: DomainCapitalChips, Category: "规模资金",
		Kind: "number", Unit: "元", ScaleHint: "yi", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "净流入 >0", Op: ">", Value: 0.0},
			{Label: "大幅流入 ≥5000万", Op: ">=", Value: 5e7},
			{Label: "大单流入 ≥1亿", Op: ">=", Value: 1e8},
		},
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetQuotes,
		ExprIdent: "main_net", Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "main_net_pct", Label: "主力净占比", Domain: DomainCapitalChips, Category: "规模资金",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "明显流入 ≥5%", Op: ">=", Value: 5.0},
			{Label: "强力抢筹 ≥12%", Op: ">=", Value: 12.0},
		},
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetQuotes,
		ExprIdent: "main_net_pct", Status: FieldStatusReady, Layer: "L1", Histogram: true,
	},
	{
		ID: "sina_net_amount", Label: "新浪资金净流入", Domain: DomainCapitalChips, Category: "规模资金",
		Kind: "number", Unit: "元", ScaleHint: "yi", Ops: numOps,
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetMoneyFlowSina,
		ExprIdent: "sina_net_amount", Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "sina_net_pct", Label: "新浪净流入占比", Domain: DomainCapitalChips, Category: "规模资金",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetMoneyFlowSina,
		ExprIdent: "sina_net_pct", Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "in_lhb", Label: "当日上龙虎榜", Domain: DomainCapitalChips, Category: "龙虎榜",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetLHB,
		ExprIdent: "in_lhb", Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "lhb_net_buy", Label: "龙虎榜净买额", Domain: DomainCapitalChips, Category: "龙虎榜",
		Kind: "number", Unit: "元", ScaleHint: "yi", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "龙虎榜净买 >0", Op: ">", Value: 0.0},
			{Label: "大额净买 ≥5000万", Op: ">=", Value: 5e7},
		},
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetLHB,
		ExprIdent: "lhb_net_buy", Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "lhb_deal_ratio", Label: "龙虎榜成交占比", Domain: DomainCapitalChips, Category: "龙虎榜",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetLHB,
		Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "chip_profit_ratio", Label: "筹码获利盘比例", Domain: DomainCapitalChips, Category: "筹码结构",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "获利丰厚 ≥80%", Op: ">=", Value: 80.0},
			{Label: "超跌套牢 ≤20%", Op: "<=", Value: 20.0},
		},
		Cadence: CadenceDaily, HistoryMode: HistorySnapshotOnly, Dataset: DatasetTDXDaily,
		ExprIdent: "chip_profit_ratio", Status: FieldStatusReady, Layer: "L2",
	},

	// ==================== 4. 技术与形态 (technical_pattern) ====================
	{
		ID: "drawdown_20d", Label: "20日高点回撤", Domain: DomainTechnicalPattern, Category: "技术派生",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "紧贴前高 ≥-3%", Op: ">=", Value: -3.0},
			{Label: "健康回踩 -10%~-3%", Op: "between", Value: -10.0, Value2: -3.0},
			{Label: "深度回调 ≤-15%", Op: "<=", Value: -15.0},
		},
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "drawdown_20d", Status: FieldStatusReady, Layer: "L2",
	},
	{
		ID: "drawdown_60d", Label: "60日高点回撤", Domain: DomainTechnicalPattern, Category: "技术派生",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "drawdown_60d", Status: FieldStatusReady, Layer: "L2",
	},
	{
		ID: "vol_ratio_5d", Label: "5日量比", Domain: DomainTechnicalPattern, Category: "技术派生",
		Kind: "number", Unit: "倍", ScaleHint: "raw", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "放量 ≥1.5倍", Op: ">=", Value: 1.5},
			{Label: "缩量 ≤0.7倍", Op: "<=", Value: 0.7},
		},
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "vol_ratio_5d", Status: FieldStatusReady, Layer: "L2",
	},
	{
		ID: "vol_ratio_20d", Label: "20日量比", Domain: DomainTechnicalPattern, Category: "技术派生",
		Kind: "number", Unit: "倍", ScaleHint: "raw", Ops: numOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "vol_ratio_20d", Status: FieldStatusReady, Layer: "L2",
	},
	{
		ID: "consec_up", Label: "连涨天数", Domain: DomainTechnicalPattern, Category: "技术派生",
		Kind: "number", Unit: "天", ScaleHint: "raw", Ops: intOps,
		Presets: []FieldBucket{
			{Label: "连涨 ≥3天", Op: ">=", Value: 3},
			{Label: "连涨 ≥5天", Op: ">=", Value: 5},
		},
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "consec_up", Status: FieldStatusReady, Layer: "L2",
	},
	{
		ID: "zt_count_10d", Label: "近10日涨停次数", Domain: DomainTechnicalPattern, Category: "技术派生",
		Kind: "number", Unit: "次", ScaleHint: "raw", Ops: intOps,
		Presets: []FieldBucket{
			{Label: "有涨停基因 ≥1次", Op: ">=", Value: 1},
			{Label: "高频妖股 ≥3次", Op: ">=", Value: 3},
		},
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "zt_count_10d", Status: FieldStatusReady, Layer: "L2",
	},
	{
		ID: "zt_count_20d", Label: "近20日涨停次数", Domain: DomainTechnicalPattern, Category: "技术派生",
		Kind: "number", Unit: "次", ScaleHint: "raw", Ops: intOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "zt_count_20d", Status: FieldStatusReady, Layer: "L2",
	},
	{
		ID: "bias_20", Label: "20日乖离率", Domain: DomainTechnicalPattern, Category: "技术派生",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "贴近20日线 -2%~3%", Op: "between", Value: -2.0, Value2: 3.0},
			{Label: "高位偏离 ≥15%", Op: ">=", Value: 15.0},
			{Label: "超跌偏离 ≤-10%", Op: "<=", Value: -10.0},
		},
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "bias_20", Status: FieldStatusReady, Layer: "L2", ChartOverlay: "MA20",
	},
	{
		ID: "atr14_pct", Label: "14日波动率(ATR%)", Domain: DomainTechnicalPattern, Category: "技术派生",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "atr14_pct", Status: FieldStatusReady, Layer: "L2",
	},
	{
		ID: "expr", Label: "技术公式", Domain: DomainTechnicalPattern, Category: "技术形态",
		Kind: "expr", Ops: exprOnlyOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		Status: FieldStatusReady, Layer: "L2",
	},

	// ==================== 4b. 观澜原式 + 超级图表扩展指标 (technical_pattern) ====================
	// 顶底信号（主图 tdSignal）
	{
		ID: "td_yellow", Label: "顶底·黄K趋势", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "td_yellow", Status: FieldStatusReady, Layer: "L2", ChartOverlay: "tdSignal",
	},
	{
		ID: "td_yellow_out", Label: "顶底·黄转出警示", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "td_yellow_out", Status: FieldStatusReady, Layer: "L2", ChartOverlay: "tdSignal",
	},
	{
		ID: "td_orange", Label: "底·蓝K(空头锁存)", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "td_orange", Status: FieldStatusReady, Layer: "L2", ChartOverlay: "tdSignal",
	},
	{
		ID: "td_bottom_confirm", Label: "顶底·底确认", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "td_bottom_confirm", Status: FieldStatusReady, Layer: "L2", ChartOverlay: "tdSignal",
	},
	{
		ID: "td_weak_rec", Label: "顶底·弱反抽", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "td_weak_rec", Status: FieldStatusReady, Layer: "L2", ChartOverlay: "tdSignal",
	},
	// 横盘突破Z（主图 boxZ）
	{
		ID: "boxz_breakout", Label: "箱体Z·突破信号☆", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "boxz_breakout", Status: FieldStatusReady, Layer: "L2", ChartOverlay: "boxZ",
	},
	{
		ID: "boxz_resonance", Label: "箱体Z·共振突破◆", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "boxz_resonance", Status: FieldStatusReady, Layer: "L2", ChartOverlay: "boxZ",
	},
	{
		ID: "boxz_width_pct", Label: "箱体Z·箱幅%", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "boxz_width_pct", Status: FieldStatusReady, Layer: "L2", ChartOverlay: "boxZ",
	},
	{
		ID: "boxz_flat", Label: "箱体Z·横盘蓄势", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "boxz_flat", Status: FieldStatusReady, Layer: "L2", ChartOverlay: "boxZ",
	},
	{
		ID: "boxz_tight", Label: "箱体Z·五线粘合", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "boxz_tight", Status: FieldStatusReady, Layer: "L2", ChartOverlay: "boxZ",
	},
	{
		ID: "boxz_frozen_upper", Label: "箱体Z·冻结上轨", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "number", Unit: "元", ScaleHint: "raw", Ops: numOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "boxz_frozen_upper", Status: FieldStatusReady, Layer: "L2", ChartOverlay: "boxZ",
	},
	// 完美量能 PVOL（副图 perfectVol）
	{
		ID: "pvol_heap_wma5", Label: "PVOL·WMA5堆量", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "number", Unit: "倍", Ops: numOps,
		Presets: []FieldBucket{{Label: "≥2.0 堆量区", Op: ">=", Value: 2.0}},
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "pvol_heap_wma5", Status: FieldStatusReady, Layer: "L2", ChartPane: "perfectVol",
	},
	{
		ID: "pvol_is_heap", Label: "PVOL·是否堆量", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "pvol_is_heap", Status: FieldStatusReady, Layer: "L2", ChartPane: "perfectVol",
	},
	{
		ID: "pvol_heap_wma5_up", Label: "PVOL·堆量上行", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "pvol_heap_wma5_up", Status: FieldStatusReady, Layer: "L2", ChartPane: "perfectVol",
	},
	{
		ID: "pvol_liang_wang", Label: "PVOL·250 日量王", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "pvol_liang_wang", Status: FieldStatusReady, Layer: "L2", ChartPane: "perfectVol",
	},
	{
		ID: "pvol_fake_yin", Label: "PVOL·假阴真阳", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "pvol_fake_yin", Status: FieldStatusReady, Layer: "L2", ChartPane: "perfectVol",
	},
	{
		ID: "pvol_amo_new_high", Label: "PVOL·AMO新高", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "pvol_amo_new_high", Status: FieldStatusReady, Layer: "L2", ChartPane: "perfectVol",
	},
	{
		ID: "pvol_v5_up", Label: "PVOL·五倍量涨", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "pvol_v5_up", Status: FieldStatusReady, Layer: "L2", ChartPane: "perfectVol",
	},
	{
		ID: "pvol_v5_dn", Label: "PVOL·五倍量跌", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "pvol_v5_dn", Status: FieldStatusReady, Layer: "L2", ChartPane: "perfectVol",
	},
	{
		ID: "pvol_v2_up", Label: "PVOL·二倍量涨", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "pvol_v2_up", Status: FieldStatusReady, Layer: "L2", ChartPane: "perfectVol",
	},
	{
		ID: "pvol_v2_dn", Label: "PVOL·二倍量跌", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "pvol_v2_dn", Status: FieldStatusReady, Layer: "L2", ChartPane: "perfectVol",
	},
	{
		ID: "pvol_shrink", Label: "PVOL·缩倍量", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "pvol_shrink", Status: FieldStatusReady, Layer: "L2", ChartPane: "perfectVol",
	},
	{
		ID: "pvol_vol_yin_y", Label: "PVOL·黄K放量阴线", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "pvol_vol_yin_y", Status: FieldStatusReady, Layer: "L2", ChartPane: "perfectVol",
	},
	// 捕捞季节 FISH（副图 fish）
	{
		ID: "fish_xys1", Label: "捕捞·XYS1快线", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "number", Ops: numOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "fish_xys1", Status: FieldStatusReady, Layer: "L2", ChartPane: "fish",
	},
	{
		ID: "fish_xys2", Label: "捕捞·XYS2慢线", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "number", Ops: numOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "fish_xys2", Status: FieldStatusReady, Layer: "L2", ChartPane: "fish",
	},
	{
		ID: "fish_cys13", Label: "捕捞·CYS13盈亏", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "fish_cys13", Status: FieldStatusReady, Layer: "L2", ChartPane: "fish",
	},
	{
		ID: "fish_xyshsl", Label: "捕捞·13日换手均线", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "≥1.8% 彩柱线", Op: ">=", Value: 1.8},
			{Label: "≥3.8% 大鱼线", Op: ">=", Value: 3.8},
			{Label: "≥6.1% 极热线", Op: ">=", Value: 6.1},
		},
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "fish_xyshsl", Status: FieldStatusReady, Layer: "L2", ChartPane: "fish",
	},
	{
		ID: "fish_level", Label: "捕捞·四档叠柱", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "number", Ops: intOps,
		Presets: []FieldBucket{{Label: "≥1 彩柱", Op: ">=", Value: 1}, {Label: "≥3 大鱼", Op: ">=", Value: 3}},
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "fish_level", Status: FieldStatusReady, Layer: "L2", ChartPane: "fish",
	},
	{
		ID: "fish_big_fish", Label: "捕捞·大鱼信号", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "fish_big_fish", Status: FieldStatusReady, Layer: "L2", ChartPane: "fish",
	},
	{
		ID: "fish_gold", Label: "捕捞·有效金叉", Domain: DomainTechnicalPattern, Category: "观澜原式",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		ExprIdent: "fish_gold", Status: FieldStatusReady, Layer: "L2", ChartPane: "fish",
	},
	// 通用超级图表代表性指标（方向字段 ExprIdent 留空：supertrend_dir 是函数而非裸标识符）
	{
		ID: "supertrend_dir", Label: "超级趋势方向", Domain: DomainTechnicalPattern, Category: "指标信号",
		Kind: "number", Ops: numOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetTDXDaily,
		Status: FieldStatusReady, Layer: "L2", ChartOverlay: "supertrend",
	},

	// ==================== 5. 短线情绪与打板 (sentiment_pool) ====================
	{
		ID: "in_zt", Label: "今日涨停", Domain: DomainSentimentPool, Category: "短线连板",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceRealtime, HistoryMode: HistoryPointInTime, Dataset: DatasetPools,
		ExprIdent: "in_zt", Status: FieldStatusReady, Layer: "L1_pool",
	},
	{
		ID: "in_zb", Label: "今日炸板", Domain: DomainSentimentPool, Category: "短线连板",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetPools,
		ExprIdent: "in_zb", Status: FieldStatusReady, Layer: "L1_pool",
	},
	{
		ID: "in_yzt", Label: "昨日涨停", Domain: DomainSentimentPool, Category: "短线连板",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetPools,
		ExprIdent: "in_yzt", Status: FieldStatusReady, Layer: "L1_pool",
	},
	{
		ID: "in_dt", Label: "今日跌停", Domain: DomainSentimentPool, Category: "短线连板",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceRealtime, HistoryMode: HistoryPointInTime, Dataset: DatasetPools,
		ExprIdent: "in_dt", Status: FieldStatusReady, Layer: "L1_pool",
	},
	{
		ID: "board_count", Label: "今日连板数", Domain: DomainSentimentPool, Category: "短线连板",
		Kind: "number", Unit: "板", ScaleHint: "raw", Ops: intOps,
		Presets: []FieldBucket{
			{Label: "首板 =1板", Op: "==", Value: 1},
			{Label: "二板 =2板", Op: "==", Value: 2},
			{Label: "高标 ≥3板", Op: ">=", Value: 3},
		},
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetPools,
		ExprIdent: "board_count", Status: FieldStatusReady, Layer: "L1_pool",
	},
	{
		ID: "prev_board", Label: "昨日连板数", Domain: DomainSentimentPool, Category: "短线连板",
		Kind: "number", Unit: "板", ScaleHint: "raw", Ops: intOps,
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetPools,
		ExprIdent: "prev_board", Status: FieldStatusReady, Layer: "L1_pool",
	},
	{
		ID: "days", Label: "几天几板(天数)", Domain: DomainSentimentPool, Category: "短线连板",
		Kind: "number", Unit: "天", ScaleHint: "raw", Ops: intOps,
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetPools,
		Status: FieldStatusReady, Layer: "L1_pool",
	},
	{
		ID: "boards", Label: "几天几板(板数)", Domain: DomainSentimentPool, Category: "短线连板",
		Kind: "number", Unit: "板", ScaleHint: "raw", Ops: intOps,
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetPools,
		Status: FieldStatusReady, Layer: "L1_pool",
	},
	{
		ID: "seal_breaks", Label: "炸板次数", Domain: DomainSentimentPool, Category: "短线连板",
		Kind: "number", Unit: "次", ScaleHint: "raw", Ops: intOps,
		Presets: []FieldBucket{
			{Label: "封死未开 =0次", Op: "==", Value: 0},
			{Label: "烂板 ≥3次", Op: ">=", Value: 3},
		},
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetPools,
		ExprIdent: "seal_breaks", Status: FieldStatusReady, Layer: "L1_pool",
	},
	{
		ID: "seal_fund", Label: "封单金额", Domain: DomainSentimentPool, Category: "短线连板",
		Kind: "number", Unit: "元", ScaleHint: "yi", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "大封单 ≥1亿", Op: ">=", Value: 1e8},
			{Label: "巨量封单 ≥5亿", Op: ">=", Value: 5e8},
		},
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetPools,
		ExprIdent: "seal_fund", Status: FieldStatusReady, Layer: "L1_pool",
	},
	{
		ID: "seal_amount_ratio", Label: "封成比", Domain: DomainSentimentPool, Category: "短线连板",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "强封 ≥10%", Op: ">=", Value: 10.0},
			{Label: "极强封单 ≥30%", Op: ">=", Value: 30.0},
		},
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetPools,
		ExprIdent: "seal_amount_ratio", Status: FieldStatusReady, Layer: "L1_pool",
	},
	{
		ID: "seal_mv_ratio", Label: "封流比", Domain: DomainSentimentPool, Category: "短线连板",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "强封流 ≥2%", Op: ">=", Value: 2.0},
		},
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetPools,
		ExprIdent: "seal_mv_ratio", Status: FieldStatusReady, Layer: "L1_pool",
	},
	{
		ID: "first_seal", Label: "首封时间", Domain: DomainSentimentPool, Category: "短线连板",
		Kind: "time", ScaleHint: "time", Ops: timeOps,
		Presets: []FieldBucket{
			{Label: "早盘秒板 ≤09:35", Op: "<=", Value: "09:35:00"},
			{Label: "早盘封板 ≤10:00", Op: "<=", Value: "10:00:00"},
			{Label: "尾盘偷袭 ≥14:30", Op: ">=", Value: "14:30:00"},
		},
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetPools,
		Status: FieldStatusReady, Layer: "L1_pool",
	},
	{
		ID: "last_seal", Label: "末封时间", Domain: DomainSentimentPool, Category: "短线连板",
		Kind: "time", ScaleHint: "time", Ops: timeOps,
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetPools,
		Status: FieldStatusReady, Layer: "L1_pool",
	},
	{
		ID: "board_type", Label: "涨停板型", Domain: DomainSentimentPool, Category: "短线连板",
		Kind: "text", Ops: textOps,
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetPools,
		Status: FieldStatusReady, Layer: "L1_pool",
	},
	{
		ID: "promoted", Label: "昨涨停晋级", Domain: DomainSentimentPool, Category: "短线连板",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetPools,
		Status: FieldStatusReady, Layer: "L1_pool",
	},
	{
		ID: "suc_rate", Label: "封板成功率", Domain: DomainSentimentPool, Category: "短线连板",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetPools,
		Status: FieldStatusReady, Layer: "L1_pool",
	},
	{
		ID: "again", Label: "回封板", Domain: DomainSentimentPool, Category: "短线连板",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetPools,
		Status: FieldStatusReady, Layer: "L1_pool",
	},
	{
		ID: "reason", Label: "涨停原因", Domain: DomainSentimentPool, Category: "短线连板",
		Kind: "text", Ops: []string{"contains", "not_contains"},
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetPools,
		Status: FieldStatusReady, Layer: "L1_pool",
	},

	// ==================== 6. 基础属性、板块与事件 (basic_events) ====================
	{
		ID: "board", Label: "上市板块", Domain: DomainBasicEvents, Category: "市场分类",
		Kind: "enum", Ops: enumOps, EnumOptions: []string{"主板", "创业板", "科创板", "北交所"},
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetQuotes,
		Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "industry", Label: "所属行业", Domain: DomainBasicEvents, Category: "市场分类",
		Kind: "text", Ops: textOps,
		Cadence: CadenceDaily, HistoryMode: HistorySnapshotOnly, Dataset: DatasetQuotes,
		Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "is_st", Label: "ST 警示", Domain: DomainBasicEvents, Category: "市场分类",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetQuotes,
		ExprIdent: "is_st", Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "suspended", Label: "停牌状态", Domain: DomainBasicEvents, Category: "市场分类",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetQuotes,
		Status: FieldStatusReady, Layer: "L1",
	},
	{
		ID: "list_days", Label: "上市天数", Domain: DomainBasicEvents, Category: "市场分类",
		Kind: "number", Unit: "天", ScaleHint: "raw", Ops: intOps,
		Presets: []FieldBucket{
			{Label: "排除次新 ≥60天", Op: ">=", Value: 60},
			{Label: "满一年 ≥365天", Op: ">=", Value: 365},
			{Label: "次新股 ≤180天", Op: "<=", Value: 180},
		},
		Cadence: CadenceDaily, HistoryMode: HistorySnapshotOnly, Dataset: DatasetQuotes,
		Status: FieldStatusReady, Layer: "L1",
	},

	// ==================== Batch 2 扩展字段（M4 已接入，status=ready） ====================
	{
		ID: "concept_tags", Label: "所属概念", Domain: DomainBasicEvents, Category: "市场分类",
		Kind: "text", Ops: textOps,
		Cadence: CadenceDaily, HistoryMode: HistorySnapshotOnly, Dataset: DatasetConcepts,
		Status: FieldStatusReady, Layer: "L3",
	},
	{
		ID: "index_tags", Label: "指数成分", Domain: DomainBasicEvents, Category: "市场分类",
		Kind: "enum", Ops: enumOps, EnumOptions: []string{"沪深300", "中证500", "中证1000", "科创50", "创业板指"},
		Cadence: CadenceDaily, HistoryMode: HistorySnapshotOnly, Dataset: DatasetConstituents,
		Status: FieldStatusReady, Layer: "L3",
	},
	{
		ID: "margin_balance", Label: "融资余额", Domain: DomainCapitalChips, Category: "两融北向",
		Kind: "number", Unit: "元", ScaleHint: "yi", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "融资活跃 ≥5亿", Op: ">=", Value: 5e8},
			{Label: "核心融资标的 ≥20亿", Op: ">=", Value: 2e9},
		},
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetMargin,
		ExprIdent: "margin_balance", Status: FieldStatusReady, Layer: "L3",
	},
	{
		ID: "margin_net_buy", Label: "融资净买入", Domain: DomainCapitalChips, Category: "两融北向",
		Kind: "number", Unit: "元", ScaleHint: "yi", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "融资净买 >0", Op: ">", Value: 0.0},
			{Label: "大额融资净买 ≥5000万", Op: ">=", Value: 5e7},
			{Label: "融资抢筹 ≥1亿", Op: ">=", Value: 1e8},
		},
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetMargin,
		ExprIdent: "margin_net_buy", Status: FieldStatusReady, Layer: "L3",
	},
	{
		ID: "northbound_ratio", Label: "北向持股占比", Domain: DomainCapitalChips, Category: "两融北向",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "北向持股 ≥1%", Op: ">=", Value: 1.0},
			{Label: "北向重仓 ≥3%", Op: ">=", Value: 3.0},
			{Label: "外资核心 ≥5%", Op: ">=", Value: 5.0},
		},
		Cadence: CadenceQuarterly, HistoryMode: HistoryPointInTime, Dataset: DatasetNorthbound,
		ExprIdent: "northbound_ratio", Status: FieldStatusReady, Layer: "L3",
	},
	{
		ID: "earnings_forecast_type", Label: "业绩预告类型", Domain: DomainBasicEvents, Category: "事件排雷",
		Kind: "enum", Ops: enumOps, EnumOptions: []string{"预增", "略增", "扭亏", "续盈", "减亏", "预减", "略减", "首亏", "续亏", "增亏"},
		Cadence: CadenceEvent, HistoryMode: HistoryPointInTime, Dataset: DatasetEventsForecast,
		Status: FieldStatusReady, Layer: "L3",
	},
	{
		ID: "forecast_profit_yoy", Label: "预告净利增幅", Domain: DomainBasicEvents, Category: "事件排雷",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "预告高增 ≥50%", Op: ">=", Value: 50.0},
			{Label: "预告翻倍 ≥100%", Op: ">=", Value: 100.0},
		},
		Cadence: CadenceEvent, HistoryMode: HistoryPointInTime, Dataset: DatasetEventsForecast,
		ExprIdent: "forecast_profit_yoy", Status: FieldStatusReady, Layer: "L3",
	},
	{
		ID: "unlock_days", Label: "距限售解禁天数", Domain: DomainBasicEvents, Category: "事件排雷",
		Kind: "number", Unit: "天", ScaleHint: "raw", Ops: intOps,
		Presets: []FieldBucket{
			{Label: "避开30天内解禁 ≥30天", Op: ">=", Value: 30},
			{Label: "避开90天内解禁 ≥90天", Op: ">=", Value: 90},
			{Label: "30天内临近解禁 ≤30天", Op: "<=", Value: 30},
		},
		Cadence: CadenceEvent, HistoryMode: HistoryPointInTime, Dataset: DatasetEventsUnlock,
		ExprIdent: "unlock_days", Status: FieldStatusReady, Layer: "L3",
	},
	{
		ID: "reduce_plan", Label: "近期减持计划", Domain: DomainBasicEvents, Category: "事件排雷",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceEvent, HistoryMode: HistoryPointInTime, Dataset: DatasetEventsReduce,
		ExprIdent: "reduce_plan", Status: FieldStatusReady, Layer: "L3",
	},
	{
		ID: "buyback_active", Label: "正在回购", Domain: DomainBasicEvents, Category: "事件排雷",
		Kind: "bool", Ops: boolOps,
		Cadence: CadenceEvent, HistoryMode: HistoryPointInTime, Dataset: DatasetEventsBuyback,
		ExprIdent: "buyback_active", Status: FieldStatusReady, Layer: "L3",
	},
	{
		ID: "pledge_ratio", Label: "质押比例", Domain: DomainBasicEvents, Category: "事件排雷",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "低质押安全 ≤10%", Op: "<=", Value: 10.0},
			{Label: "极低质押 ≤5%", Op: "<=", Value: 5.0},
			{Label: "高质押风险 ≥30%", Op: ">=", Value: 30.0},
		},
		Cadence: CadenceEvent, HistoryMode: HistoryPointInTime, Dataset: DatasetEventsPledge,
		ExprIdent: "pledge_ratio", Status: FieldStatusReady, Layer: "L3",
	},
	{
		ID: "inst_survey_30d", Label: "近30日机构调研次数", Domain: DomainBasicEvents, Category: "事件排雷",
		Kind: "number", Unit: "次", ScaleHint: "raw", Ops: intOps,
		Presets: []FieldBucket{
			{Label: "有机构调研 ≥1次", Op: ">=", Value: 1},
			{Label: "密集调研 ≥3次", Op: ">=", Value: 3},
		},
		Cadence: CadenceEvent, HistoryMode: HistoryPointInTime, Dataset: DatasetEventsSurvey,
		ExprIdent: "inst_survey_30d", Status: FieldStatusReady, Layer: "L3",
	},
	{
		ID: "hot_rank", Label: "人气热榜排名", Domain: DomainSentimentPool, Category: "情绪热度",
		Kind: "number", Unit: "名", ScaleHint: "raw", Ops: intOps,
		Presets: []FieldBucket{
			{Label: "人气前20 ≤20名", Op: "<=", Value: 20},
			{Label: "人气前50 ≤50名", Op: "<=", Value: 50},
			{Label: "上热榜 ≤100名", Op: "<=", Value: 100},
		},
		Cadence: CadenceRealtime, HistoryMode: HistorySnapshotOnly, Dataset: DatasetHotRank,
		ExprIdent: "hot_rank", Status: FieldStatusReady, Layer: "L3",
	},
	{
		ID: "pe_percentile_3y", Label: "3年PE分位", Domain: DomainQuoteValuation, Category: "估值指标",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "历史极低估 ≤20%", Op: "<=", Value: 20.0},
			{Label: "历史偏低 ≤35%", Op: "<=", Value: 35.0},
			{Label: "历史偏高 ≥80%", Op: ">=", Value: 80.0},
		},
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetValuation,
		ExprIdent: "pe_percentile_3y", Status: FieldStatusReady, Layer: "L3",
	},
	{
		ID: "pb_percentile_3y", Label: "3年PB分位", Domain: DomainQuoteValuation, Category: "估值指标",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "历史低PB ≤20%", Op: "<=", Value: 20.0},
			{Label: "历史偏低 ≤35%", Op: "<=", Value: 35.0},
		},
		Cadence: CadenceDaily, HistoryMode: HistoryPointInTime, Dataset: DatasetValuation,
		ExprIdent: "pb_percentile_3y", Status: FieldStatusReady, Layer: "L3",
	},
	{
		ID: "dividend_yield", Label: "股息率(TTM)", Domain: DomainFinancials, Category: "分红估值",
		Kind: "number", Unit: "%", ScaleHint: "pct", Ops: numOps,
		Presets: []FieldBucket{
			{Label: "稳健分红 ≥2%", Op: ">=", Value: 2.0},
			{Label: "高股息 ≥4%", Op: ">=", Value: 4.0},
			{Label: "超高股息 ≥6%", Op: ">=", Value: 6.0},
		},
		Cadence: CadenceDaily, HistoryMode: HistorySnapshotOnly, Dataset: DatasetQuotes,
		ExprIdent: "dividend_yield", Status: FieldStatusReady, Layer: "L1", Histogram: true,
	},
}

var fieldCatalogIndex = func() map[string]FieldDef {
	m := make(map[string]FieldDef, len(fieldCatalog))
	for _, f := range fieldCatalog {
		m[f.ID] = f
	}
	return m
}()

// attachFieldGlossary 保留子项来源与公式，并补齐所属 study 的防误读红线及图例。
func attachFieldGlossary(f FieldDef) FieldDef {
	if f.Glossary != nil {
		g := cloneTermGlossary(*f.Glossary)
		f.Glossary = &g
	}
	for _, key := range []string{f.ID, f.ExprIdent} {
		if f.Glossary != nil {
			break
		}
		if g, ok := TermGlossaryLookup(key); ok {
			f.Glossary = &g
		}
	}
	for _, key := range []string{f.ChartOverlay, f.ChartPane} {
		if key == "" {
			continue
		}
		if g, ok := TermGlossaryLookup(key); ok {
			if f.Glossary == nil {
				f.Glossary = &g
			} else {
				if g.Caveat != "" && !strings.Contains(f.Glossary.Caveat, g.Caveat) {
					f.Glossary.Caveat = strings.TrimSpace(f.Glossary.Caveat + " " + g.Caveat)
				}
				if len(f.Glossary.LegendGuide) == 0 {
					f.Glossary.LegendGuide = g.LegendGuide
				}
			}
			return f
		}
	}
	return f
}

// Catalog 返回全部 6 大域字段定义副本（含 ready 与 planned 槽位，术语词条深拷贝挂载）。
func Catalog() []FieldDef {
	out := make([]FieldDef, len(fieldCatalog))
	for i, f := range fieldCatalog {
		out[i] = attachFieldGlossary(f)
	}
	return out
}

// ReadyCatalog 仅返回本期已接入可求值的字段列表（术语词条深拷贝挂载）。
func ReadyCatalog() []FieldDef {
	out := make([]FieldDef, 0, len(fieldCatalog))
	for _, f := range fieldCatalog {
		if f.Status == FieldStatusReady {
			out = append(out, attachFieldGlossary(f))
		}
	}
	return out
}

// FieldByID 按字段 ID 查找统一契约（术语词条深拷贝挂载）。
func FieldByID(id string) (FieldDef, bool) {
	f, ok := fieldCatalogIndex[strings.TrimSpace(id)]
	if !ok {
		return FieldDef{}, false
	}
	return attachFieldGlossary(f), true
}
