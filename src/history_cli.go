package main

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func historyCLI(args []string) error {
	exe, e := os.Executable()
	if e != nil {
		return e
	}
	dir = filepath.Join(filepath.Dir(exe), "data")
	if len(args) == 0 {
		return fmt.Errorf("指定历史操作")
	}
	start := time.Now()
	p := params{}
	for _, arg := range args[1:] {
		k, v, ok := strings.Cut(arg, "=")
		if !ok {
			return fmt.Errorf("需要 字段=值")
		}
		p[k] = v
	}
	b, e := openHistory()
	if e != nil {
		return e
	}
	var result obj
	switch args[0] {
	case "prepare", "revise":
		raw, err := os.ReadFile(p["input"])
		if err != nil {
			return err
		}
		var ss []historySource
		if err = json.Unmarshal(raw, &ss); err != nil {
			return err
		}
		for i := range ss {
			ss[i].Revision = args[0] == "revise"
		}
		result, e = prepareHistory(ss)
	case "fill", "update":
		result, e = updateHistory(b, p, args[0] == "update")
	case "status":
		if b == nil {
			return fmt.Errorf("尚未整理历史行情")
		}
		codes := map[string]bool{}
		n, files, conflicts := 0, 0, 0
		for _, part := range b.files {
			for c := range part.ByCode {
				codes[c] = true
			}
			n += part.Rows
			files += part.Sources
			conflicts += part.Conflicts
		}
		bySource := map[string]int{}
		for _, mask := range b.index.Market {
			for _, k := range []string{"daily", "adj_factor", "suspend_d"} {
				if mask&historyMask(k) != 0 {
					bySource[k]++
				}
			}
		}
		dates := b.index.Calendar
		result = obj{"marketDates": bySource, "marketStart": b.marketStart, "codes": len(codes), "rows": n, "sources": files, "conflicts": conflicts, "segments": len(b.files), "from": dates[0], "through": dates[len(dates)-1], "days": len(dates)}
	case "read":
		if b == nil {
			return fmt.Errorf("尚未整理历史行情")
		}
		code := identifier(b.index.Aliases, full(p["code"]))
		if !aShare(code) || dateID(p["date"]) == 0 {
			return fmt.Errorf("指定 code、date")
		}
		pts, err := b.points(code, dateID(p["from"]), dateID(p["date"]))
		if err != nil {
			return err
		}
		rows := []obj{}
		for _, pt := range pts {
			row := obj{"date": pt.Day, "flags": pt.Flags, "trade": pt.Flags&hasTrade != 0, "confirmedHalt": pt.suspended()}
			for i, name := range []string{"open", "high", "low", "close", "pre_close", "volume", "amount", "adj_factor", "turnover"} {
				if pt.Flags&(1<<i) != 0 {
					row[name+"_conflict"] = true
				}
				if !math.IsNaN(pt.V[i]) {
					row[name] = pt.V[i]
				}
			}
			rows = append(rows, row)
		}
		result = obj{"code": code, "rows": rows}
	default:
		return fmt.Errorf("未知历史操作")
	}
	if e != nil {
		return e
	}
	result["external"] = netCalls.Load()
	result["elapsedMs"] = time.Since(start).Milliseconds()
	fmt.Println(string(toJSON(result)))
	if result["incomplete"] != nil {
		return fmt.Errorf("仅发布已校验的部分，补充未完成")
	}
	if rejected, ok := result["rejected"].([]string); ok && len(rejected) > 0 {
		return fmt.Errorf("部分来源校验失败")
	}
	return nil
}
