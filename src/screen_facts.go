package main

import (
	"slices"
	"strings"
)

// Opt-in columns. A caller omitting fields keeps the original, inexpensive projection.
var scanFields = strings.Fields(`delta_pct delta_amount relative delta_relative
 is_zt is_dt touched opened in_zt in_dt in_zb in_yzt prev_board board_count promoted
 first_seal last_seal seal_breaks seal_fund seal_amount_ratio seal_mv_ratio main_net main_net_pct
 pct_5d pct_10d pct_20d pct_60d pct_120d pct_250d drawdown_20d drawdown_60d pos_60d
 vol_ratio_5d vol_ratio_20d consec_up bias_20 atr14_pct zt_count_10d zt_count_20d`)

func tableBool(id string) bool {
	switch id {
	case "is_st", "suspended", "is_zt", "is_dt", "touched", "opened", "in_zt", "in_dt", "in_zb", "in_yzt", "promoted":
		return true
	}
	return false
}

func scanSummary(id string) string {
	switch id {
	case "delta_pct":
		return "共享截面相对可比基准的涨幅变化（实时取同一时段至少五分钟前的最近基准，回放取同段上一个观察点），单位为百分点。"
	case "delta_amount":
		return "共享截面与可比基准之间的成交额增量（实时取同一时段至少五分钟前的最近基准，回放取同段上一个观察点），单位为元。"
	case "relative":
		return "当前涨幅减去同一截面市场涨幅中位数，单位为百分点。"
	case "delta_relative":
		return "相对市场中位数的涨幅在两次可比采样之间的变化，单位为百分点。"
	case "is_zt", "is_dt":
		return "原始成交价达到当日发布的对应限价，与正式名单独立。"
	case "touched", "opened":
		return "截至观察时点曾达到涨停价。触板未封还要求现价低于涨停价，可以同时处于跌停。"
	case "in_zt", "in_dt", "in_zb":
		return "当日盘后正式名单身份。盘中、回放及不完整名单中无法确认的身份留空。"
	case "in_yzt", "prev_board":
		return "上一交易日正式涨停名单及其连板数。"
	case "promoted", "board_count":
		return "收盘按正式涨停名单，盘中按共享截面估计板位。晋级须昨日涨停且今日板位更高。"
	case "first_seal", "last_seal":
		return "当日正式涨停或炸板记录的时间，输入六位时分秒，例如 093500。"
	case "seal_breaks", "seal_fund":
		return "仅取当日盘后正式记录，缺失留空。封单金额单位为元。"
	case "seal_amount_ratio":
		return "正式封单金额 ÷ 当日成交额 × 100%。"
	case "seal_mv_ratio":
		return "正式封单金额 ÷ 流通市值 × 100%。"
	case "main_net", "main_net_pct":
		return "东财当日盘后主力净额（元）及净占比（%），盘中和回放留空。"
	case "zt_count_10d", "zt_count_20d":
		return "最近指定根有效日 K 中原始末价达到当日涨停价的次数。含形成中日柱，跳过全天停牌。"
	case "vol_ratio_5d", "vol_ratio_20d":
		return "当前累计成交量 ÷ 含当前日柱的指定根有效日 K 平均成交量。"
	case "pos_60d":
		return "现价在最近 60 根日 K 最高、最低价之间的位置（%），含形成中日柱。"
	case "consec_up":
		return "连续收涨的有效日 K 根数，含形成中日柱，全天停牌跳过。"
	}
	if slices.Contains(scanFields, id) {
		return "按有效日 K 及观察日定点前复权计算，含形成中日柱，全天停牌跳过。"
	}
	return ""
}

type poolIndex struct {
	rows       map[string]poolRow
	incomplete bool
}

func indexPool(rows []poolRow, partial bool) poolIndex {
	p := poolIndex{map[string]poolRow{}, partial || rows == nil}
	for _, v := range rows {
		p.rows[full(v.C)] = v
	}
	return p
}

func (p poolIndex) member(c string) any {
	if _, ok := p.rows[c]; ok {
		return true
	}
	if p.incomplete {
		return nil
	}
	return false
}

// Independent from formal membership. Only the explicit unbounded marker
// rules out a price hit without a valid limit pair.
func priceEvents(close, high, up, down float64, free bool) (upper, lower, touch, opened any) {
	if free && close > 0 {
		return false, false, false, false
	}
	known, hit, atUp, atDown := priceState(close, high, up, down)
	if !known {
		return
	}
	if high > 0 || atUp {
		touch, opened = hit, hit && !atUp
	}
	return atUp, atDown, touch, opened
}

func (s tableRequest) anyOf(fields ...string) bool { return slices.ContainsFunc(fields, s.needs) }

func (t *tableFacts) attachMarket(dates []string, s tableRequest, rows []*securityRow, out obj) {
	if len(rows) == 0 {
		return
	}
	var prev, up, down, broken poolIndex
	var funds map[string]obj
	formal := t.anchor == t.date && !t.replay
	if s.anyOf("in_yzt", "prev_board", "promoted") || !formal && s.needs("board_count") {
		if d := previousDay(dates, t.date); d != "" {
			v, e := limitList(d)
			prev = indexPool(v["zt"], e != nil)
			if e != nil {
				out["priorPoolError"] = e.Error()
			}
		} else {
			prev.incomplete = true
		}
	}
	if formal && s.anyOf("in_zt", "in_dt", "in_zb", "board_count", "promoted", "first_seal", "last_seal", "seal_breaks", "seal_fund", "seal_amount_ratio", "seal_mv_ratio") {
		v, e := limitList(t.date)
		up, down, broken = indexPool(v["zt"], e != nil), indexPool(v["dt"], e != nil), indexPool(v["zb"], e != nil)
		if e != nil {
			out["poolError"] = e.Error()
		}
	}
	if formal && s.anyOf("main_net", "main_net_pct") {
		var err error
		funds, err = stockFunds(t.date)
		if err != nil {
			out["fundError"] = err.Error()
		}
	}
	free := map[string]bool{}
	prices := s.anyOf("is_zt", "is_dt", "touched", "opened") || s.plan.events
	if prices {
		bands := t.u.bands
		if !t.live() && len(bands.Items) == 0 {
			bands, _ = priceBands(t.date)
		}
		for _, v := range bands.Items {
			if unbounded(v) {
				free[str(v[0])] = true
			}
		}
	}
	changes := s.anyOf("delta_pct", "delta_amount", "relative", "delta_relative")
	for _, r := range rows {
		c := r.Code
		x := obj{}
		r.extra = x
		if changes {
			v := obj{}
			t.changes(c, v)
			x["delta_pct"], x["delta_amount"], x["relative"], x["delta_relative"] = v["deltaPct"], v["deltaAmount"], v["relative"], v["deltaRelative"]
		}
		if prices {
			x["is_zt"], x["is_dt"], x["touched"], x["opened"] = priceEvents(r.Close, r.High, r.up, r.down, free[c])
		}
		if prev.rows != nil {
			x["in_yzt"] = prev.member(c)
			x["prev_board"] = positiveCell(float64(prev.rows[c].Lbc))
		}
		if formal && r.stamp == "" {
			if f := funds[c]; f != nil {
				x["main_net"] = f["net"]
				if numberPresent(f["netRatio"]) {
					x["main_net_pct"] = num(f["netRatio"])
				}
			}
			if up.rows != nil {
				x["in_zt"], x["in_dt"], x["in_zb"] = up.member(c), down.member(c), broken.member(c)
				v, ok := up.rows[c]
				if ok {
					x["board_count"] = positiveCell(float64(v.Lbc))
				} else {
					v, ok = broken.rows[c]
				}
				if ok {
					x["first_seal"], x["last_seal"] = positiveCell(float64(v.Fbt)), positiveCell(float64(v.Lbt))
					if v.HasOpens {
						x["seal_breaks"] = float64(v.Zbc)
					}
					if v.HasFund {
						x["seal_fund"] = v.Fund
						if r.Amount > 0 {
							x["seal_amount_ratio"] = v.Fund / r.Amount * 100
						}
						if r.Cap != nil && *r.Cap > 0 {
							x["seal_mv_ratio"] = v.Fund / *r.Cap * 100
						}
					}
				}
			}
		} else if !formal && r.Pool == "zt" && (!prev.incomplete || prev.rows[c].Lbc > 0) {
			x["board_count"] = positiveCell(float64(r.Level))
		}
		if s.needs("promoted") {
			if x["in_yzt"] == false || x["in_zt"] == false || !formal && t.banded[c] && r.Pool != "zt" {
				x["promoted"] = false
			} else if n, ok := x["board_count"].(float64); ok && prev.rows[c].Lbc > 0 {
				x["promoted"] = n > float64(prev.rows[c].Lbc)
			}
		}
	}
}
