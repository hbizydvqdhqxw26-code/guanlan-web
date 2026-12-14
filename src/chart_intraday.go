package main

import (
	"fmt"
	studies "guanlanweb/studies"
	"math"
	"slices"
	"strings"
	"time"
)

// A single frame supplies both the screen and the provisional daily bar.
// No second quote request, and no attempt to turn a tick into a minute candle.
func (c *chartWindow) bindFrame(f *frame) error {
	if f == nil || f.date != c.day || len(f.end) < 5 || f.at == "" {
		return fmt.Errorf("快照日期或时点不符")
	}
	c.tick = quote{}
	c.at = f.at
	end := f.end
	if q, ok := f.carried[c.code]; ok {
		end = max(end, q.stamp)
	}
	if c.index {
		for _, i := range f.index {
			if i["code"] == c.code {
				end = max(end, str(i["time"]))
			}
		}
	}
	c.until = min(c.until, end[:5])
	if q, ok := f.lookup(c.code); ok && len(q.stamp) == 8 && q.stamp <= end && q.stamp >= "09:25:00" && (q.stamp <= "11:30:00" || q.stamp >= "13:00:00") {
		if t, e := time.Parse(time.DateTime, iso(c.day)+" "+q.stamp); e == nil && (len(f.at) < 19 || t.Format(time.DateTime) <= f.at[:19]) {
			c.tick = q
		}
	}
	if c.index {
		for _, ix := range f.index {
			stamp := str(ix["time"])
			if ix["code"] == c.code && len(stamp) == 8 && stamp >= "09:25:00" && (len(f.at) < 19 || iso(c.day)+" "+stamp <= f.at[:19]) {
				c.tick = quote{Code: c.code, stamp: stamp, Prev: num(ix["prev"]), Close: num(ix["close"])}
			}
		}
	}
	return nil
}

func (c chartWindow) developingBar() (studies.BarInput, string, error) {
	if c.live && !c.index {
		q := c.tick
		b := studies.BarInput{Date: iso(c.day), RawOpen: q.Open, RawHigh: q.High, RawLow: q.Low, RawClose: q.Close, PrevClose: q.Prev, ReferenceSource: q.RefSource, Volume: q.Vol, Amount: q.Amount, Turnover: math.NaN()}
		if !(b.PrevClose > 0) {
			b.PrevClose = math.NaN()
			b.UnverifiedPrevClose = true
		}
		if !(b.Volume > 0) {
			b.Volume = math.NaN()
		}
		if !(b.Amount > 0) {
			b.Amount = math.NaN()
		}
		if len(q.stamp) != 8 {
			return b, "", fmt.Errorf("缺少截止时点以内的有效报价")
		}
		checkPrices(&b)
		if !finite(b.RawClose) && !finite(b.RawOpen) && !finite(b.RawHigh) && !finite(b.RawLow) && !finite(b.Volume) && !finite(b.Amount) {
			return b, "", fmt.Errorf("该帧无成交数据")
		}
		return b, "rt_k " + q.stamp, nil
	}
	t, feed, err := readMinuteDay(c.code, c.day, c.until, c.live, c.index)
	if err != nil {
		return studies.BarInput{}, "", err
	}
	b, err := c.aggregateMinutes(t)
	if err != nil {
		return b, "", err
	}
	b.PrevClose = math.NaN()
	if c.index {
		b.Volume = math.NaN()
	} else {
		b.PrevClose, b.ReferenceSource = stockReference(c.day, c.code)
	}
	b.UnverifiedPrevClose = !c.index && !(b.PrevClose > 0)
	source := feed + " " + c.until
	if expected := len(sessionKeys(1, c.until)); len(t.Items) < expected {
		source += fmt.Sprintf(" · 临时柱仅覆盖 %d/%d 分钟", len(t.Items), expected)
	}
	return b, source, nil
}

// The ex-rights reference is available before the closing record.
func stockReference(day, code string) (float64, string) {
	bands, _ := priceBands(day)
	for _, r := range bands.Items {
		if r[0] == code {
			return reference(nil, false, num(r[2]))
		}
	}
	return 0, ""
}

func minuteEnd(feed, code, period, until string) string {
	if feed == "stk_mins" && period == "1" && strings.HasSuffix(code, ".BJ") && until == "15:00" {
		return "15:01"
	}
	return until
}

func regularMinutes(feed, code, period string, raw table) (table, map[string]string) {
	if minuteEnd(feed, code, period, "15:00") == "15:00" {
		return raw, nil
	}
	times := map[string]string{}
	empty := map[string]bool{}
	for _, row := range raw.Items {
		if len(row) == 8 && row[0] == code && strings.HasSuffix(str(row[1]), " 15:00:00") && row[6] == 0. && row[7] == 0. {
			empty[str(row[1])] = true
		}
	}
	for _, row := range raw.Items {
		if len(row) != 8 || row[0] != code {
			continue
		}
		stamp := str(row[1])
		if len(stamp) == 19 && stamp[11:] == "15:01:00" && num(row[6]) > 0 && empty[stamp[:11]+"15:00:00"] {
			times[stamp[:11]+"15:00:00"] = stamp
		}
	}
	out := table{Fields: raw.Fields, Has_more: raw.Has_more}
	for _, row := range raw.Items {
		if len(row) == 8 && row[0] == code {
			stamp := str(row[1])
			if len(stamp) == 19 {
				if stamp[11:] > "15:01:00" {
					continue
				}
				if times[stamp] != "" && row[6] == 0.0 {
					continue
				}
				if stamp[11:] == "15:01:00" {
					if times[stamp[:11]+"15:00:00"] == "" {
						continue
					}
					row = slices.Clone(row)
					row[1] = stamp[:11] + "15:00:00"
				}
			}
		}
		out.Items = append(out.Items, row)
	}
	return out, times
}

func (c chartWindow) aggregateMinutes(t table) (studies.BarInput, error) {
	b := studies.BarInput{Date: iso(c.day), Turnover: math.NaN()}
	grid := sessionKeys(1, c.until)
	rows := make(map[string][]any, len(grid))
	for _, r := range t.Items {
		if len(r) != 8 || r[0] != c.code {
			return b, fmt.Errorf("分钟代码或字段异常")
		}
		stamp := str(r[1])
		if len(stamp) != 19 || stamp[:10] != b.Date || !closedSlot(stamp, 1) || stamp[11:16] > c.until || rows[stamp[11:16]] != nil {
			return b, fmt.Errorf("分钟日期、截止或重复异常")
		}
		rows[stamp[11:16]] = r
	}
	totals := t.totals
	if totals == nil {
		totals = minuteTotals(c.day, t.Items, nil, 1)
	}
	var pt minutePoint
	for _, clock := range grid {
		if rows[clock] != nil {
			pt = totals[clock]
		}
	}
	if pt.Close <= 0 {
		return b, fmt.Errorf("截止前无成交")
	}
	b.RawOpen, b.RawHigh, b.RawLow, b.RawClose = pt.Open, pt.High, pt.Low, pt.Close
	if pt.MissingHigh {
		b.RawHigh = math.NaN()
	}
	if pt.MissingOpen {
		b.RawOpen = math.NaN()
	}
	if pt.MissingLow {
		b.RawLow = math.NaN()
	}
	b.Volume, b.Amount = studies.Hands(pt.Shares), pt.Amount
	if pt.MissingVolume {
		b.Volume = math.NaN()
	}
	if pt.MissingAmount {
		b.Amount = math.NaN()
	}
	return b, nil
}

func periodKey(day, period string) string {
	if period == "103" {
		return day[:7]
	}
	if period == "102" {
		d, _ := time.Parse(time.DateOnly, day)
		y, w := d.ISOWeek()
		return fmt.Sprintf("%d/%d", y, w)
	}
	return day
}
func (c chartWindow) unfinished(last string) bool {
	if c.minute() {
		return false
	}
	if c.anchor != c.day && last == iso(c.day) && c.until < "15:00" {
		return true
	}
	if c.period == "101" {
		return false
	}
	if c.next != "" {
		return periodKey(last, c.period) == periodKey(iso(c.next), c.period)
	}
	if periodKey(last, c.period) != periodKey(iso(c.day), c.period) {
		return false
	}
	d, _ := time.Parse(time.DateOnly, last)
	if c.period == "102" && d.Weekday() == time.Friday {
		return false
	}
	return true
}

func (c chartWindow) metadata(data chartSeries) obj {
	last := data.bars[len(data.bars)-1].Date
	out := obj{"date": c.day, "code": c.code, "cutoff": c.until, "adjust": data.adjust, "requestedAdjust": c.adjust, "klt": c.period, "live": c.live, "source": data.source, "partialNote": data.note, "through": last, "first": data.bars[0].Date, "unfinished": c.unfinished(last), "factorDate": data.factorDate}
	if c.at != "" {
		out["at"] = c.at
	}
	if c.tick.Close > 0 {
		price := obj{"price": c.tick.Close, "time": c.tick.stamp}
		if c.tick.observedAt != "" {
			c.tick.describeClose(c.day, price)
		}
		out["quote"] = price
	}
	if c.minute() {
		out["minuteStatus"] = "closed"
		if data.minuteTime != "" {
			out["minuteTime"], out["minuteClose"] = data.minuteTime, data.minuteClose
		}
		if !c.index && !c.live && c.anchor == c.day && c.until == "15:00" {
			addOfficialClose(out, c.day, c.code)
		}
		if c.tick.Close > 0 {
			out["minuteStatus"] = "closed+quote"
		}
	}
	return out
}

// Native minute timestamps label the closed end of each interval. The
// separate 09:30 opening print is valid, but a tick between slots is not.
func closedSlot(stamp string, step int) bool {
	if len(stamp) != 19 || step <= 0 || stamp[16:] != ":00" {
		return false
	}
	t, e := time.Parse(time.DateTime, stamp)
	if e != nil {
		return false
	}
	m := t.Hour()*60 + t.Minute()
	return (m >= 570 && m <= 690 && (m-570)%step == 0) || (m > 780 && m <= 900 && (m-780)%step == 0)
}
