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

func live() (obj, error) {
	snap, e := frameAt("")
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
			return ts("moneyflow_dc", params{"trade_date": day}, "trade_date,ts_code,name,pct_change,net_amount,net_amount_rate,buy_sm_amount", ttl(day))
		})
		if e != nil {
			return nil, e
		}
		result := map[string]obj{}
		seen := map[string]bool{}
		for _, r := range t.Items {
			c := str(r[1])
			if r[0] != day || c == "" || seen[c] {
				return nil, fmt.Errorf("资金日期或身份不符")
			}
			seen[c] = true
			if numberPresent(r[4]) {
				result[c] = obj{"code": c, "name": r[2], "pct": r[3], "net": num(r[4]) * 10000, "netRatio": r[5], "small": opt(r[6], 10000)}
			}
		}
		return result, nil
	})
}
func flow(day, direction string) (obj, error) {
	return memo("flow"+day+direction, postTTL(day, 10*time.Minute), func() (obj, error) {
		funds, e := stockFunds(day)
		if e != nil {
			return nil, e
		}
		d, e := dayFor(day)
		if e != nil && !closingObservation(day, nil) {
			return nil, e
		}
		if d == nil {
			d = &dayData{Summary: obj{"sampleOnly": true}}
		}
		want := len(d.Rows)
		rows := make([]obj, 0, len(funds))
		for _, q := range d.Rows {
			if f, ok := funds[q.Code]; ok {
				r := obj{"code": q.Code, "name": q.Name, "close": q.Close, "pct": q.Pct, "net": f["net"], "netRatio": f["netRatio"], "small": f["small"]}
				q.describeReference(r)
				rows = append(rows, r)
			}
		}
		// Net flow has its own publication time. An absent daily price
		// leaves price fields blank, not the fund row or its denominator.
		if d.Summary["sampleOnly"] == true {
			u, err := identities(day)
			if err != nil {
				return nil, err
			}
			want = len(u.listed) - len(u.suspended)
			for c, f := range funds {
				if _, ok := d.ByCode[c]; ok || !u.listed[c] || u.suspended[c] {
					continue
				}
				rows = append(rows, obj{"code": c, "name": str(f["name"]), "net": f["net"], "netRatio": f["netRatio"], "small": f["small"]})
			}
		}
		slices.SortFunc(rows, func(a, b obj) int {
			c := cmp.Or(cmp.Compare(num(b["net"]), num(a["net"])), cmp.Compare(str(a["code"]), str(b["code"])))
			if direction == "out" {
				return -c
			}
			return c
		})
		return obj{"date": day, "rows": rows[:min(len(rows), 100)], "source": "Tushare moneyflow_dc · 盘后主力净额排名", "status": dataset(len(rows), want, nil), "coverage": len(rows), "universe": want}, nil
	})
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
