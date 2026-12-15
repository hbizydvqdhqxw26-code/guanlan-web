package main

import (
	"fmt"
	"golang.org/x/text/encoding/simplifiedchinese"
	"io"
	"net/http"

	"slices"
	"sort"
	"strconv"
	"strings"
	"time"
)

func get(endpoint, ref string) ([]byte, error) {
	slots <- struct{}{}
	defer func() { <-slots }()
	req, e := http.NewRequest("GET", endpoint, nil)
	if e != nil {
		return nil, e
	}
	req.Header.Set("Referer", ref)
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/142.0.0.0 Safari/537.36")
	netCalls.Add(1)
	r, e := client.Do(req)
	if e != nil && (strings.Contains(e.Error(), "EOF") || strings.Contains(e.Error(), "TLS handshake timeout")) {
		netCalls.Add(1)
		r, e = client.Do(req)
	}
	if e != nil {
		return nil, e
	}
	defer r.Body.Close()
	if r.StatusCode != 200 {
		return nil, fmt.Errorf("%s HTTP %d", req.Host, r.StatusCode)
	}
	return io.ReadAll(io.LimitReader(r.Body, 8<<20))
}
func tradingDays() (table, error) {
	return memo("sessions"+today(), time.Hour, func() (table, error) {
		return ts("trade_cal", params{"exchange": "SSE", "is_open": "1", "start_date": "20220101", "end_date": today()[:4] + "1231"}, "cal_date", 24*time.Hour*30)
	})
}
func openDay(day string) bool {
	t, e := tradingDays()
	return e == nil && slices.ContainsFunc(t.Items, func(r []any) bool { return r[0] == day })
}

// Observation dates follow the existing quote feed, which starts at 09:30.
// Before that, the exchange stage advances independently of the date list.
func sessionDate(at time.Time) string {
	t := at.In(sh)
	d := t.Format("20060102")
	if t.Format("15:04") < "09:30" {
		return shift(d, -1)
	}
	return d
}

func calendar() ([]string, error) {
	last := sessionDate(now())
	return memo("calendar"+last, 5*time.Minute, func() ([]string, error) {
		var days []string
		{
			v, e := tradingDays()
			if e != nil {
				return nil, e
			}
			for _, r := range v.Items {
				if d := str(r[0]); len(d) == 8 && d <= last {
					days = append(days, d)
				}
			}
		}
		sort.Sort(sort.Reverse(sort.StringSlice(days)))
		if len(days) == 0 {
			return nil, fmt.Errorf("无可用交易日")
		}
		return days, nil
	})
}

// The exchange clock advances even when the latest selectable observation
// is still yesterday's close. No new quote source is implied by a stage.
func tradingStage(at time.Time, open bool) string {
	if !open {
		return "休市"
	}
	switch hm := at.In(sh).Format("15:04"); {
	case hm < "09:15":
		return "盘前"
	case hm < "09:25":
		return "开盘集合竞价"
	case hm < "09:30":
		return "等待连续竞价"
	case hm < "11:30":
		return "连续竞价"
	case hm < "13:00":
		return "午间休市"
	case hm < "14:57":
		return "连续竞价"
	case hm < "15:00":
		return "收盘集合竞价"
	default:
		return "已收盘"
	}
}

func sessionPhase(at time.Time, day string, open bool) string {
	stage := tradingStage(at, open)
	if open && day != at.In(sh).Format("20060102") {
		return "盘前"
	}
	switch stage {
	case "开盘集合竞价", "等待连续竞价":
		return "盘前"
	case "午间休市":
		return "午休"
	case "连续竞价", "收盘集合竞价":
		return "盘中"
	}
	return stage
}

func cutoff(day string, at time.Time) string {
	t := at.In(sh)
	if day != t.Format("20060102") {
		return "15:00"
	}
	hm := t.Format("15:04")
	if hm > "11:30" && hm < "13:00" {
		return "11:30"
	}
	return min("15:00", hm)
}

// The exchange clock and the availability of each dataset are independent.
func session(dates []string) obj {
	t := now()
	day := dates[0]
	open := openDay(t.Format("20060102"))
	phase := sessionPhase(t, day, open)
	closeDay := day
	snapshot := day == t.Format("20060102") && (phase == "盘中" || phase == "午休")
	if snapshot {
		closeDay = previousDay(dates, day)
	}
	return obj{"date": day, "days": dates, "phase": phase, "stage": tradingStage(t, open), "cutoff": cutoff(day, t), "preferLive": snapshot, "slots": sessionKeys(1, "15:00"), "closeDate": closeDay, "requested": t.Format(time.DateTime)}
}

type security struct{ Name, Industry, Market, Spell, Listed, Status, Exchange, Delisted string }

const listingFields = "ts_code,name,industry,market,cnspell,list_date,list_status,exchange,delist_date"

func validInterval(listed, delisted string) bool {
	if _, err := time.Parse("20060102", listed); err != nil {
		return false
	}
	if delisted == "" {
		return true
	}
	_, err := time.Parse("20060102", delisted)
	return err == nil && listed < delisted
}

func listing(r []any) (string, security, error) {
	if len(r) != 9 {
		return "", security{}, fmt.Errorf("证券目录残行")
	}
	c := str(r[0])
	s := security{Name: str(r[1]), Industry: str(r[2]), Market: str(r[3]), Spell: str(r[4]), Listed: str(r[5]), Status: str(r[6]), Exchange: str(r[7]), Delisted: str(r[8])}
	if !aShare(c) || s.Status != "L" || s.Exchange == "" || s.Exchange != map[string]string{"SH": "SSE", "SZ": "SZSE", "BJ": "BSE"}[c[7:]] {
		return "", security{}, fmt.Errorf("上市状态或交易所不符 %s", c)
	}
	if !validInterval(s.Listed, s.Delisted) || r[8] != nil && s.Delisted == "" && r[8] != "" {
		return "", security{}, fmt.Errorf("上市区间异常 %s", c)
	}
	return c, s, nil
}

type directory struct {
	Names   map[string]security
	AsOf    string
	Skipped int
}

func catalog() (directory, error) {
	return memo("names"+today(), time.Hour, func() (directory, error) {
		return cached("security-v3-"+today(), 24*time.Hour, func() (directory, error) {
			d := directory{Names: map[string]security{}, AsOf: today()}
			pages := map[string]int{}
			for off := 0; ; off += 5000 {
				v, e := direct("stock_basic", params{"list_status": "L", "limit": "5000", "offset": strconv.Itoa(off)}, listingFields)
				if e != nil {
					return directory{}, e
				}
				if strings.Join(v.Fields, ",") != listingFields {
					return directory{}, fmt.Errorf("证券目录字段不符")
				}
				for _, r := range v.Items {
					if len(r) == 9 && (r[6] == "UN" || validCode.MatchString(str(r[0])) && !aShare(str(r[0]))) {
						continue
					}
					c, s, err := listing(r)
					if err != nil {
						d.Skipped++
						continue
					}
					if page, seen := pages[c]; seen {
						if page != off {
							return directory{}, fmt.Errorf("证券目录分页重复 %s", c)
						}
						d.Skipped++
						if previous := d.Names[c]; previous.Listed != s.Listed || previous.Delisted != s.Delisted {
							delete(d.Names, c)
						}
						continue
					}
					pages[c] = off
					d.Names[c] = s
				}
				if len(v.Items) < 5000 && !v.Has_more {
					break
				}
				if len(v.Items) != 5000 || off >= 20000 {
					return directory{}, fmt.Errorf("证券目录分页异常")
				}
			}
			if len(d.Names) == 0 {
				return directory{}, fmt.Errorf("证券目录不全")
			}
			return d, nil
		})
	})
}
func short(code string) string {
	if len(code) == 9 {
		return strings.ToLower(code[7:]) + code[:6]
	}
	return code
}
func full(c string) string {
	if len(c) != 6 {
		return c
	}
	switch c[0] {
	case '6':
		return c + ".SH"
	case '9', '4', '8':
		return c + ".BJ"
	}
	return c + ".SZ"
}
func number(s string) float64 { x, _ := strconv.ParseFloat(s, 64); return x }

// Tencent snapshots include their own exchange timestamp and five price levels.
func quotes(code string) (map[string]obj, error) {
	raw, e := get("https://qt.gtimg.cn/q="+short(code), "https://gu.qq.com/")
	if e != nil {
		return nil, e
	}
	b, e := simplifiedchinese.GBK.NewDecoder().Bytes(raw)
	if e != nil {
		return nil, e
	}
	out := map[string]obj{}
	for _, s := range strings.Split(string(b), ";") {
		v := strings.Split(s, "~")
		if len(v) < 49 || len(v[30]) < 14 || len(v[2]) != 6 {
			continue
		}
		ask, bid := [][]float64{}, [][]float64{}
		for i := 0; i < 5; i++ {
			ask = append(ask, []float64{number(v[27-i*2]), number(v[28-i*2])})
			bid = append(bid, []float64{number(v[9+i*2]), number(v[10+i*2])})
		}
		c := full(v[2])
		out[c] = obj{"name": v[1], "code": c, "date": v[30][:8], "time": v[30][8:14], "close": number(v[3]), "prev": number(v[4]), "pct": number(v[32]), "ask": ask, "bid": bid, "source": "腾讯行情"}
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("无盘口快照")
	}
	return out, nil
}

var indices = [][2]string{{"000001.SH", "上证指数"}, {"399001.SZ", "深证成指"}, {"399006.SZ", "创业板指"}, {"000688.SH", "科创50"}, {"899050.BJ", "北证50"}}

const indexCloseFields = "ts_code,trade_date,close,pct_chg"

func indexRequest(code, day string) closeRequest {
	fields := indexCloseFields
	if code == "000001.SH" || code == "399106.SZ" {
		fields += ",amount"
	}
	return closeRequest{"index_daily", params{"ts_code": code, "start_date": shift(day, -420), "end_date": day}, fields}
}

func indexSeries(code, day string) ([]obj, error) {
	return memo("idx"+code+day, postTTL(day, 30*time.Minute), func() ([]obj, error) {
		req := indexRequest(code, day)
		t, e := ts(req.name, req.p, req.fields, ttl(day))
		if e != nil && req.fields != indexCloseFields {
			if old, ok := readCached[table](cachePath("ts2"+req.name+string(toJSON(req.p))+indexCloseFields), 0); ok && strings.Join(old.Fields, ",") == indexCloseFields {
				t, e = old, nil
			}
		}
		if e != nil {
			return nil, e
		}
		rows := make([]obj, 0, len(t.Items))
		for _, r := range t.Items {
			if len(r) < 4 || r[0] != code || len(str(r[1])) != 8 || str(r[1]) > day || num(r[2]) <= 0 && (len(r) != 5 || num(r[4]) <= 0) {
				continue
			}
			bar := obj{"date": r[1]}
			if num(r[2]) > 0 {
				bar["close"], bar["pct"] = r[2], r[3]
			}
			if len(r) == 5 && num(r[4]) > 0 {
				bar["amount"] = dailyYuan(num(r[4]))
			}
			rows = append(rows, bar)
		}
		sort.Slice(rows, func(i, j int) bool { return str(rows[i]["date"]) < str(rows[j]["date"]) })
		if len(rows) == 0 || rows[len(rows)-1]["date"] != day || rows[len(rows)-1]["close"] == nil {
			return rows, fmt.Errorf("指数 %s 缺 %s 收盘", code, day)
		}
		return rows, nil
	})
}
func marketIndices(day string) []obj {
	result := make([]obj, len(indices))
	var jobs []func()
	for i, v := range indices {
		jobs = append(jobs, func() {
			rows, e := indexSeries(v[0], day)
			x := obj{"name": v[1], "code": v[0]}
			if e != nil {
				x["error"] = e.Error()
			} else {
				last := rows[len(rows)-1]
				x["close"] = last["close"]
				x["pct"] = last["pct"]
				x["bars"] = rows
				x["final"], x["source"] = true, "index_daily"
			}
			result[i] = x
		})
	}
	parallel(jobs...)
	return result
}
