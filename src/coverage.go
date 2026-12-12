package main

import (
	"fmt"
	"math"

	"strings"
	"time"
)

// The exchange listing interval, not the presence of a price, defines identity.
// Keep suspended names in the universe. Their price rows are optional.
type universe struct {
	day               string
	listed, suspended map[string]bool
}

func postTTL(day string, normal time.Duration) time.Duration {
	if day == today() {
		return min(normal, 45*time.Second)
	}
	return normal
}
func identities(day string) (*universe, error) {
	return memo("identities:"+day, 5*time.Minute, func() (*universe, error) {
		cat, e := catalog()
		if e != nil {
			return nil, e
		}
		u := &universe{day: day, listed: map[string]bool{}, suspended: map[string]bool{}}
		for c, s := range cat.Names {
			if len(s.Listed) != 8 || !aShare(c) {
				return nil, fmt.Errorf("上市身份异常 %s", c)
			}
			if s.Listed <= day {
				u.listed[c] = true
			}
		}
		if day < today() {
			retired, e := memo("delisted:"+today(), 12*time.Hour, func() (table, error) {
				return ts("stock_basic", params{"list_status": "D"}, "ts_code,list_date,delist_date", 12*time.Hour)
			})
			if e != nil {
				return nil, e
			}
			for _, r := range retired.Items {
				c := str(r[0])
				if !aShare(c) {
					continue
				}
				if len(str(r[1])) != 8 || len(str(r[2])) != 8 {
					return nil, fmt.Errorf("退市区间异常 %s", c)
				}
				if str(r[1]) <= day && day < str(r[2]) {
					u.listed[c] = true
				}
			}
		}
		if len(u.listed) == 0 {
			return nil, fmt.Errorf("无可核对的上市身份")
		}
		// A price-band file also contains B shares. Never union it into the directory.
		bands, e := priceBands(day)
		if e != nil {
			return nil, e
		}
		known := map[string]bool{}
		for _, r := range bands.Items {
			c := str(r[0])
			if r[1] != day || known[c] {
				return nil, fmt.Errorf("限价日期或身份重复 %s", c)
			}
			known[c] = true
		}
		var unmapped bool
		for c := range u.listed {
			if strings.HasSuffix(c, ".BJ") && !known[c] {
				unmapped = true
				break
			}
		}
		if unmapped {
			aliases, e := ts("bse_mapping", params{}, "o_code,n_code", 24*time.Hour)
			if e != nil || len(aliases.Items) >= 1000 {
				return nil, fmt.Errorf("北交所代码对照不可核实")
			}
			for _, r := range aliases.Items {
				old, newCode := str(r[0]), str(r[1])
				if u.listed[newCode] && !known[newCode] && known[old] && !u.listed[old] {
					delete(u.listed, newCode)
					u.listed[old] = true
				}
			}
		}
		for c := range known {
			if aShare(c) && !strings.HasPrefix(c, "900") && !u.listed[c] {
				return nil, fmt.Errorf("限价表存在目录外证券 %s，身份待核", c)
			}
		}
		// No records is a legitimate answer here, unlike a missing daily snapshot.
		susp, e := ts("suspend_d", params{"trade_date": day}, "ts_code,trade_date,suspend_timing,suspend_type", min(ttl(day), 5*time.Minute))
		if e != nil {
			return nil, e
		}
		resumed := map[string]bool{}
		for _, r := range susp.Items {
			c := str(r[0])
			if r[1] != day || !validCode.MatchString(c) || (r[3] != "R" && r[3] != "S") {
				return nil, fmt.Errorf("停复牌记录不符 %s", c)
			}
			if !u.listed[c] {
				continue
			}
			if r[3] == "R" {
				resumed[c] = true
			} else if r[2] == nil || r[2] == "" {
				u.suspended[c] = true
			}
		}
		for c := range resumed {
			delete(u.suspended, c)
		}
		return u, nil
	})
}

type coverage struct {
	State     string `json:"state"`
	Listed    int    `json:"listed"`
	Expected  int    `json:"expected"`
	Valid     int    `json:"valid"`
	Suspended int    `json:"suspended"`
	NoTrade   int    `json:"noTrade"`
	Missing   int    `json:"missing"`
	Invalid   int    `json:"invalid"`
	BadTime   int    `json:"badTime"`
	Unknown   int    `json:"unexpected"`
	Duplicate int    `json:"duplicate"`
	Example   string `json:"example,omitempty"`
}

func (v coverage) err() error {
	if v.State == "complete" {
		return nil
	}
	return fmt.Errorf("行情未齐 %d/%d，缺 %d、无效 %d、时间异常 %d、目录外 %d、重复 %d %s", v.Valid+v.NoTrade, v.Expected, v.Missing, v.Invalid, v.BadTime, v.Unknown, v.Duplicate, v.Example)
}
func numberPresent(a any) bool {
	x, ok := a.(float64)
	return ok && finite(x)
}
func validBar(o, h, l, c, ref, vol, amount any) bool {
	for _, x := range []any{o, h, l, c, ref, vol, amount} {
		if !numberPresent(x) || num(x) <= 0 {
			return false
		}
	}
	return num(h) >= max(num(o), num(c)) && num(l) <= min(num(o), num(c))
}
func zeroBar(o, h, l, c, ref, vol, amount any) bool {
	if vol != 0.0 || amount != 0.0 || !numberPresent(ref) || num(ref) <= 0 {
		return false
	}
	for _, x := range []any{o, h, l, c} {
		if x != 0.0 && x != ref {
			return false
		}
	}
	return true
}
func sourceClock(day, stamp, phase string, at time.Time) bool {
	t, e := time.ParseInLocation(time.DateTime, stamp, sh)
	if e != nil || len(stamp) != 19 || stamp[:10] != iso(day) || t.After(at) {
		return false
	}
	h := stamp[11:]
	switch phase {
	case "盘中":
		return h >= "09:30:00" && (h <= "11:30:00" || h >= "13:00:00") && h <= "15:00:00" && freshTime(day, h, at)
	case "午休":
		return h >= "11:30:00" && h < "11:31:00"
	default:
		return h >= "15:00:00"
	}
}

// Daily and rt_k have different column orders and different volume/amount units.
func (u *universe) check(t table, phase string, at time.Time) coverage {
	v := coverage{Listed: len(u.listed), Suspended: len(u.suspended), Expected: len(u.listed) - len(u.suspended), State: "partial"}
	seen := map[string]bool{}
	issue := func(c string) {
		if v.Example == "" || c < v.Example {
			v.Example = c
		}
	}
	rt := phase != ""
	for _, r := range t.Items {
		if rt && len(r) != 15 || !rt && len(r) != 10 {
			v.Invalid++
			continue
		}
		c := str(r[0])
		if !u.listed[c] {
			v.Unknown++
			issue(c)
			continue
		}
		if seen[c] {
			v.Duplicate++
			issue(c)
			continue
		}
		seen[c] = true
		if rt && !sourceClock(u.day, str(r[2]), phase, at) || !rt && r[1] != u.day {
			v.BadTime++
			issue(c)
			continue
		}
		o, h, l, close, prev := r[2], r[3], r[4], r[5], r[6]
		if rt {
			o, h, l, close, prev = r[4], r[5], r[6], r[7], r[3]
		}
		if zeroBar(o, h, l, close, prev, r[8], r[9]) && (!rt || r[10] == nil || r[10] == 0.0) {
			if !u.suspended[c] {
				v.NoTrade++
			}
			continue
		}
		// daily.pct_chg is a percentage rounded to four decimal places.
		if u.suspended[c] || !validBar(o, h, l, close, prev, r[8], r[9]) || !rt && (!numberPresent(r[7]) || math.Abs((num(close)/num(prev)-1)*100-num(r[7])) > 0.000051) {
			v.Invalid++
			issue(c)
			continue
		}
		v.Valid++
	}
	for c := range u.listed {
		if !u.suspended[c] && !seen[c] {
			v.Missing++
			issue(c)
		}
	}
	if v.Expected > 0 && v.Valid+v.NoTrade == v.Expected && v.Missing+v.Invalid+v.Unknown+v.Duplicate+v.BadTime == 0 && !t.Has_more {
		v.State = "complete"
	}
	return v
}
func checkedDaily(day string) (table, coverage, error) {
	u, e := identities(day)
	if e != nil {
		return table{}, coverage{State: "unknown"}, e
	}
	t, e := memo("raw"+day, postTTL(day, 2*time.Minute), func() (table, error) { return ts("daily", params{"trade_date": day}, dailyFields, ttl(day)) })
	if e != nil {
		return table{}, coverage{State: "unknown", Listed: len(u.listed), Expected: len(u.listed) - len(u.suspended), Suspended: len(u.suspended)}, e
	}
	v := u.check(t, "", time.Time{})
	if e = v.err(); e != nil {
		return table{}, v, e
	}
	if v.Valid == 0 {
		v.State = "empty"
		return table{}, v, fmt.Errorf("无有效日线成交")
	}
	return t, v, nil
}

func stockST(day string) (map[string]bool, error) {
	return memo("st:"+day, time.Hour, func() (map[string]bool, error) {
		t, e := ts("stock_st", params{"trade_date": day}, "ts_code,trade_date", ttl(day))
		if e != nil {
			return nil, e
		}
		st := map[string]bool{}
		for _, r := range t.Items {
			c := str(r[0])
			if r[1] != day || !aShare(c) || st[c] {
				return nil, fmt.Errorf("ST名单日期或身份异常 %s", c)
			}
			st[c] = true
		}
		return st, nil
	})
}

type equity struct{ total, floating, upper, lower float64 }

func premarket(day string) (map[string]equity, error) {
	return memo("pre:"+day, time.Hour, func() (map[string]equity, error) {
		t, e := ts("stk_premarket", params{"trade_date": day}, "ts_code,trade_date,total_share,float_share,pre_close,up_limit,down_limit", ttl(day))
		if e != nil {
			return nil, e
		}
		m := map[string]equity{}
		for _, r := range t.Items {
			c := str(r[0])
			if _, exists := m[c]; r[1] != day || !aShare(c) || exists {
				return nil, fmt.Errorf("盘前股本身份异常 %s", c)
			}
			x := equity{upper: num(r[5]), lower: num(r[6])}
			if num(r[2]) >= num(r[3]) && num(r[3]) > 0 {
				x.total = math.Round(num(r[2]) * 10000)
				x.floating = math.Round(num(r[3]) * 10000)
			}
			m[c] = x
		}
		return m, nil
	})
}
