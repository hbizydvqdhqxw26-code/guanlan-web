package cli

import (
	"encoding/json"
	"io"
	"slices"
	"strconv"
	"strings"
)

func (q request) project() bool {
	return q.overview || q.scan || q.format != "json" || q.columns != "" || q.path != "" || q.top != 0 || q.tail != 0
}

func pick(src object, keys string) object {
	o := object{}
	for _, k := range strings.Fields(keys) {
		if x, ok := src[k]; ok {
			o[k] = x
		}
	}
	return o
}

// Keep the observation envelope when narrowing a large response. Never join
// another request, or infer absent values from another market or timestamp.
const meta = "date previous cutoff anchor code name source previousSource asof asOf as_of at start end requested live current stage phase replay estimated sampleOnly stale status quoteVersion compareFrom coverage lastCoverage failedCoverage limitCoverage universe missing missingPools missingCodes excluded unknown error errors partial partialNote gaps minuteStatus reasonError basicError historyError directoryIncomplete suspensionUnknown amountCount count offset limit scopeCount miss listHash distribution aggregate factorDate through adjust klt period observation"

func feedSummary(m object) object {
	return pick(m, "at stale error stockError indexError version available failedCoverage attemptCoverage")
}

func overview(root object) object {
	o := pick(root, meta+" indices indexSource breadth turnover closeStatus archiveError")
	if m, ok := root["market"].(object); ok {
		o["market"] = pick(m, "source up flat down total median mean amount amountCount above abovePct traded coverage sampleOnly mixed missingPools error")
	}
	if m, ok := root["emotion"].(object); ok {
		o["emotion"] = pick(m, "source ztCount dtCount zbCount yztCount seal height promotion promotionBase premium premiumBase missing reasonError error")
	}
	if m, ok := root["feed"].(object); ok {
		o["feed"] = feedSummary(m)
	}
	return o
}

func (q request) selected(w io.Writer, root object, rows []object, cols []string, length, start int) error {
	result := pick(root, meta+" pageId decisions dailyBasic stockError indexError attemptCoverage unavailable previousError archiveError freshnessError")
	if m, ok := root["feed"].(object); ok {
		result["feed"] = feedSummary(m)
	}
	if q.scan && q.columns == "" && q.path == "" && q.top == 0 && q.tail == 0 {
		result = root
	}
	if packet, ok := root["packet"].(object); ok {
		result["packet"] = pick(packet, "as_of status provider layer fetched_at")
	}
	if m, ok := root["market"].(object); ok {
		result["market"] = pick(m, "coverage error missingPools sampleOnly")
	}
	if m, ok := root["emotion"].(object); ok {
		result["emotion"] = pick(m, "source missing reasonError")
	}
	if q.columns != "" {
		for i, r := range rows {
			item := pick(r, "index code day date time tradeTime observedAt observedThrough sourceTime updated sampleOnly expected total comparable final suspended retained stale priceSource referenceSource unfinished error partialNote unknown _proof _signals")
			for _, c := range cols {
				if v, ok := field(r, c); ok {
					item[c] = v
				}
			}
			rows[i] = item
		}
	}
	truncated := len(rows) < length
	if n, ok := root["count"].(json.Number); ok && (q.path == "" || q.path == "rows") {
		if total, err := strconv.Atoi(n.String()); err == nil && total > length {
			truncated = true
		}
	}
	result["selection"] = object{"path": q.path, "received": length, "start": start, "returned": len(rows), "truncated": truncated || root["truncated"] == true}
	result["rows"] = rows
	return json.NewEncoder(w).Encode(result)
}

func (q request) tableColumns(rows []object) string {
	key := q.route
	if key == "desk" {
		key = q.params.Get("view")
	}
	if q.overview {
		key = "overview"
	}
	preferred := map[string]string{
		"doctor":    "connected address pid date stage sync feedAvailable isolated",
		"overview":  "date cutoff market.up market.flat market.down market.median emotion.ztCount emotion.zbCount emotion.dtCount estimated sampleOnly",
		"market":    "date cutoff up flat down total median amount sampleOnly",
		"sentiment": "date cutoff ztCount zbCount dtCount height seal promotion source",
		"boards":    "code name quote.memberMedianPct quote.indexChangePct quote.share quote.upCount quote.count quote.expected",
		"members":   "code name price change_pct amount turnover_rate priceSource updated comparable suspended",
		"stocks":    "code name close pct amount priceSource updated comparable suspended",
		"flow":      "code name close pct net netRatio priceSource updated comparable suspended",
		"stock":     "date open high low close vol amount",
		"chart":     "day time open high low close rawClose unfinished",
		"pulse":     "time up flat down median atUp atDown total expected sampleOnly",
		"trend":     "date as_of amount.today_total amount.prev_at_now amount.delta amount.curve_end",
	}
	var cols []string
	for _, c := range strings.Fields(preferred[key]) {
		if slices.ContainsFunc(rows, func(r object) bool { _, ok := field(r, c); return ok }) {
			cols = append(cols, c)
		}
	}
	return strings.Join(cols, ",")
}
