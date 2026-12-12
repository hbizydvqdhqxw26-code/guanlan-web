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
	"strings"
	"time"
)

func live() (obj, error) {
	return memo("live", 30*time.Second, func() (obj, error) {
		t, e := ts("rt_k", params{"ts_code": "6*.SH,0*.SZ,3*.SZ,9*.BJ"}, "ts_code,name,trade_time,pre_close,open,high,low,close,vol,amount", 30*time.Second)
		if e != nil {
			return nil, e
		}
		newest := ""
		for _, r := range t.Items {
			if stamp := str(r[2]); len(stamp) >= 19 && num(r[9]) > 0 {
				newest = max(newest, stamp[:10])
			}
		}
		if newest == "" || newest > iso(today()) {
			return nil, fmt.Errorf("未取得有效报价时间")
		}
		rows := make([]quote, 0, len(t.Items))
		start, end := "23:59:59", "00:00:00"
		for _, r := range t.Items {
			stamp := str(r[2])
			if len(stamp) < 19 || stamp[:10] != newest || num(r[9]) <= 0 || num(r[7]) <= 0 || num(r[3]) <= 0 {
				continue
			}
			start = min(start, stamp[11:19])
			end = max(end, stamp[11:19])
			q := quote{Code: str(r[0]), Name: str(r[1]), Prev: num(r[3]), Open: num(r[4]), High: num(r[5]), Low: num(r[6]), Close: num(r[7]), Vol: num(r[8]) / 100, Amount: num(r[9])}
			q.Pct = round((q.Close/q.Prev-1)*100, 4)
			q.VWAP, _ = CalcDailyVWAP(q.Amount, q.Vol, q.Low, q.High)
			rows = append(rows, q)
		}
		if len(rows) == 0 {
			return nil, fmt.Errorf("实时行情没有匹配的成交")
		}
		slices.SortFunc(rows, func(a, b quote) int { return cmp.Or(cmp.Compare(b.Pct, a.Pct), cmp.Compare(a.Code, b.Code)) })
		leaders, losers := []obj{}, []obj{}
		for i := range min(len(rows), 60) {
			leaders = append(leaders, rows[i].view())
			losers = append(losers, rows[len(rows)-1-i].view())
		}
		summary := summarize(rows)
		delete(summary, "bins")
		builds.Add(1)
		return obj{"date": strings.ReplaceAll(newest, "-", ""), "start": start, "end": end, "universe": len(t.Items), "stats": summary, "leaders": leaders, "losers": losers, "source": "Tushare rt_k · 按最新报价日及有效成交筛选", "at": now().Format("15:04:05")}, nil
	})
}
func flow(day, direction string) (obj, error) {
	return memo("flow"+day+direction, 10*time.Minute, func() (obj, error) {
		t, e := memo("funds"+day, 15*time.Minute, func() (table, error) {
			return ts("moneyflow_dc", params{"trade_date": day}, "trade_date,ts_code,name,pct_change,net_amount,net_amount_rate,buy_sm_amount", ttl(day))
		})
		if e != nil {
			return nil, e
		}
		d, e := dayFor(day)
		if e != nil {
			return nil, e
		}
		rows := make([]obj, 0, len(d.Rows))
		for _, r := range t.Items {
			if r[0] != day {
				return nil, fmt.Errorf("资金日期不符")
			}
			if _, ok := d.ByCode[str(r[1])]; !ok {
				continue
			}
			if r[4] == nil {
				continue
			}
			rows = append(rows, obj{"code": r[1], "name": r[2], "pct": r[3], "net": num(r[4]) * 10000, "netRatio": r[5], "small": opt(r[6], 10000)})
		}
		slices.SortFunc(rows, func(a, b obj) int {
			c := cmp.Compare(num(b["net"]), num(a["net"]))
			if direction == "out" {
				return -c
			}
			return c
		})
		return obj{"date": day, "rows": rows[:min(len(rows), 100)], "source": "Tushare moneyflow_dc · 盘后主力净额排名", "coverage": len(rows), "universe": len(d.Rows)}, nil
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
