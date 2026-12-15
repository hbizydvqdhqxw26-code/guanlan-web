package main

import (
	"bytes"
	"cmp"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"

	"regexp"
	"slices"
	"time"
)

const fundFields = "trade_date,ts_code,name,pct_change,net_amount,net_amount_rate,buy_sm_amount"

func live() (obj, error) {
	snap, e := latest()
	if e != nil {
		return nil, e
	}
	leaders, losers := []obj{}, []obj{}
	for i := range min(len(snap.rows), 60) {
		leaders = append(leaders, snap.rows[i].view())
		losers = append(losers, snap.rows[len(snap.rows)-1-i].view())
	}
	return obj{"feed": feedStatus(), "date": snap.date, "start": snap.start, "end": snap.end, "universe": snap.total, "stats": snap.stats, "leaders": leaders, "losers": losers, "source": "Tushare rt_k · 按最新报价日及有效成交筛选", "at": snap.at[11:], "requested": snap.at}, nil
}
func stockFunds(day string) (map[string]obj, error) {
	return memo("fundRows"+day, postTTL(day, 15*time.Minute), func() (map[string]obj, error) {
		t, e := memo("funds"+day, postTTL(day, 15*time.Minute), func() (table, error) {
			return ts("moneyflow_dc", params{"trade_date": day}, fundFields, ttl(day))
		})
		if e != nil {
			return nil, e
		}
		result := map[string]obj{}
		seen := map[string]bool{}
		for _, r := range t.Items {
			if len(r) != 7 || r[0] != day || !aShare(str(r[1])) {
				continue
			}
			c := str(r[1])
			if seen[c] {
				delete(result, c)
				continue
			}
			seen[c] = true
			if numberPresent(r[4]) {
				result[c] = obj{"code": c, "name": r[2], "net": num(r[4]) * 10000, "netRatio": r[5], "small": opt(r[6], 10000)}
				if numberPresent(r[3]) {
					result[c]["fundPct"] = r[3]
				}
			}
		}
		return result, nil
	})
}
func flow(day, direction string) (obj, error) {
	dates, err := calendar()
	if err != nil {
		return nil, err
	}
	p, err := selectDeskObservation(dates, day, url.Values{"view": {"flow"}})
	if err != nil {
		return nil, err
	}
	return p.flowRows(dates, direction)
}

func (p *deskObservation) flowRows(dates []string, direction string) (obj, error) {
	day := p.anchor
	funds, e := stockFunds(day)
	// Closing the exchange does not publish the day's fund ranking. Keep
	// the last session's dated list with the selected observation's quotes.
	if day == p.date && day == today() && !p.replay && (e != nil || len(funds) == 0) {
		if prior := previousDay(dates, day); prior != "" {
			if old, err := stockFunds(prior); err == nil && len(old) > 0 {
				day, funds, e = prior, old, nil
			}
		}
	}
	if e != nil {
		return nil, e
	}
	t, e := p.section()
	if e != nil {
		return nil, e
	}
	want := len(t.u.listed) - len(t.u.suspended)
	codes := make([]string, 0, len(funds))
	for c := range funds {
		if t.u.listed[c] && !t.u.suspended[c] {
			codes = append(codes, c)
		}
	}
	slices.SortFunc(codes, func(a, b string) int {
		c := cmp.Or(cmp.Compare(num(funds[b]["net"]), num(funds[a]["net"])), cmp.Compare(a, b))
		if direction == "out" {
			return -c
		}
		return c
	})
	n := len(codes)
	rows := make([]obj, min(n, 100))
	for i, c := range codes[:len(rows)] {
		f := funds[c]
		r := t.deskRow(t.row(c), false)
		if r["name"] == c {
			r["name"] = f["name"]
		}
		for _, k := range []string{"net", "netRatio", "small", "fundPct"} {
			r[k] = f[k]
		}
		// Provider return is independent of a missing trade. Never apply a
		// previous session's return or combine one with a retained quotation.
		if day == p.date && r["pct"] == nil && f["fundPct"] != nil && !t.display(t.byCode[c]).retained {
			r["pct"], r["pctSource"] = f["fundPct"], "moneyflow_dc"
		}
		rows[i] = r
	}
	return obj{"date": p.date, "anchor": day, "quoteVersion": p.version(), "rows": rows, "source": "Tushare moneyflow_dc · 盘后主力净额排名", "status": dataset(n, want, nil), "coverage": n, "universe": want}, nil
}

var disclosureID = regexp.MustCompile(`^A[NP][0-9]{1,30}$`)

func papers(day, code, kind string) (obj, error) {
	return memo("paper"+kind+code+day, time.Hour, func() (obj, error) {
		return cached("paper"+kind+code+day, 12*time.Hour, func() (obj, error) {
			var entries []obj
			report := kind == "report"
			from := iso(shift(day, -90))
			to := iso(day)
			if report {
				b := toJSON(obj{"beginTime": from, "endTime": to, "industryCode": "*", "code": code[:6], "pageSize": 30, "pageNo": 1, "p": 1, "pageNum": 1, "pageNumber": 1})
				req, _ := http.NewRequest("POST", "https://reportapi.eastmoney.com/report/list2", bytes.NewReader(b))
				req.Header.Set("Content-Type", "application/json")
				req.Header.Set("Referer", "https://data.eastmoney.com/report/stock.jshtml")
				req.Header.Set("Origin", "https://data.eastmoney.com")
				req.Header.Set("User-Agent", "Mozilla/5.0")
				netCalls.Add(1)
				resp, e := client.Do(req)
				if e != nil {
					return nil, e
				}
				defer resp.Body.Close()
				var result struct {
					Data   []obj
					PageNo int
				}
				if json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&result) != nil || result.PageNo != 1 {
					return nil, fmt.Errorf("研报来源未确认返回页")
				}
				entries = result.Data
			} else {
				q := url.Values{"page_size": {"50"}, "page_index": {"1"}, "ann_type": {"SHA,CYB,SZA,BJA,INV"}, "client_source": {"web"}, "f_node": {"0"}, "stock_list": {code[:6]}, "begin_time": {from}, "end_time": {to}}
				b, e := get("https://np-anotice-stock.eastmoney.com/api/security/ann?"+q.Encode(), "https://data.eastmoney.com/notices/hsa/5.html")
				if e != nil {
					return nil, e
				}
				var r struct {
					Success int
					Data    struct {
						List []obj
						Page int `json:"page_index"`
					}
				}
				if json.Unmarshal(b, &r) != nil || r.Success != 1 || r.Data.Page != 1 {
					return nil, fmt.Errorf("公告来源未确认返回页")
				}
				entries = r.Data.List
			}
			list := []obj{}
			for _, r := range entries {
				stamp, id := str(r["notice_date"]), str(r["art_code"])
				if report {
					stamp, id = str(r["publishDate"]), str(r["infoCode"])
				}
				if len(stamp) < 10 || stamp[:10] > to || stamp[:10] < from || !disclosureID.MatchString(id) {
					continue
				}
				href := "https://data.eastmoney.com/notices/detail/" + code[:6] + "/" + id + ".html"
				if report {
					href = "https://data.eastmoney.com/report/zw_stock.jshtml?infocode=" + id
				}
				list = append(list, obj{"date": stamp[:10], "title": r["title"], "url": href})
			}
			return obj{"date": day, "rows": list, "source": "东方财富 · 90 自然日内首批记录，按展示日筛选"}, nil
		})
	})
}
