package main

import (
	"cmp"
	"fmt"
	"slices"
	"time"
)

func compareBoardPct(a, b any) int {
	if a == nil && b != nil {
		return 1
	}
	if a != nil && b == nil {
		return -1
	}
	return cmp.Compare(num(b), num(a))
}

// A board's published return and rise/fall counts belong to that date.
// Stock-level medians and turnover are computed only after loading its actual membership.
func boardList(day, group string) (obj, error) {
	category := map[string]string{"industry": "东财二级行业", "concept": "概念板块", "region": "地域板块", "primary": "东财一级行业", "detail": "东财三级行业"}[group]
	if category == "" {
		return nil, fmt.Errorf("未知板块类型")
	}
	return memo("boards"+day+category, 15*time.Minute, func() (obj, error) {
		t, e := memo("boardData"+day, 20*time.Minute, func() (table, error) {
			return ts("dc_index", params{"trade_date": day}, "ts_code,trade_date,name,leading,leading_code,pct_change,up_num,down_num,idx_type,level", ttl(day))
		})
		if e != nil {
			return nil, e
		}
		rows := []obj{}
		for _, r := range t.Items {
			if r[1] != day {
				return nil, fmt.Errorf("板块日期不符")
			}
			if r[8] != category && r[9] != category {
				continue
			}
			x := obj{"code": r[0], "name": r[2], "leader": obj{"name": r[3], "code": r[4]}, "pct": r[5], "up": r[6], "down": r[7]}
			if n := num(r[6]) + num(r[7]); n > 0 && r[6] != nil && r[7] != nil {
				x["red"] = round(num(r[6])*100/n, 2)
				x["moving"] = n
			}
			rows = append(rows, x)
		}
		if len(rows) == 0 {
			return nil, fmt.Errorf("%s 缺少%s", day, category)
		}
		slices.SortFunc(rows, func(a, b obj) int {
			return cmp.Or(compareBoardPct(a["pct"], b["pct"]), cmp.Compare(str(a["code"]), str(b["code"])))
		})
		return obj{"date": day, "rows": rows, "source": "Tushare dc_index · " + category}, nil
	})
}

func boardMembers(day, board string) (map[string]bool, error) {
	return memo("members"+day+board, 15*time.Minute, func() (map[string]bool, error) {
		if len(board) != 9 || board[:2] != "BK" || board[6:] != ".DC" {
			return nil, fmt.Errorf("请输入板块代码，如 BK1033.DC")
		}
		t, e := ts("dc_member", params{"trade_date": day, "ts_code": board}, "trade_date,ts_code,con_code", ttl(day))
		if e != nil {
			return nil, e
		}
		codes := map[string]bool{}
		for _, r := range t.Items {
			c := str(r[2])
			if r[0] != day || r[1] != board || !validCode.MatchString(c) || codes[c] {
				return nil, fmt.Errorf("历史成分日期、身份或代码异常")
			}
			codes[c] = true
		}
		return codes, nil
	})
}
