package cli

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"io"
	"slices"
	"strings"
	"unicode"

	"golang.org/x/text/width"
)

// Keep JSON numbers verbatim, including exact amounts and version numbers.
type object = map[string]any

func field(row object, path string) (any, bool) {
	var current any = row
	for _, part := range strings.Split(path, ".") {
		obj, ok := current.(object)
		if !ok {
			return nil, false
		}
		current, ok = obj[part]
		if !ok {
			return nil, false
		}
	}
	return current, true
}

func rowsOf(root object, path string) ([]object, error) {
	var v any = root
	if path != "" {
		var ok bool
		v, ok = field(root, path)
		if !ok {
			return nil, fmt.Errorf("找不到路径 %s，请检查原始 JSON", path)
		}
	} else {
		for _, name := range []string{"packet.data.rows", "bars", "rows", "indicatorGlossary"} {
			if value, ok := field(root, name); ok {
				v = value
				break
			}
		}
	}
	switch rows := v.(type) {
	case object:
		return []object{rows}, nil
	case []any:
		result := make([]object, 0, len(rows))
		for i, r := range rows {
			row, ok := r.(object)
			if !ok {
				row = object{"index": i, "value": r}
				if bars, ok := root["bars"].([]any); ok && len(bars) == len(rows) && strings.HasPrefix(path, "series.") {
					bar, _ := bars[i].(object)
					for _, k := range []string{"day", "date", "time", "unfinished"} {
						if x, found := bar[k]; found {
							row[k] = x
						}
					}
				}
			}
			result = append(result, row)
		}
		return result, nil
	case nil:
		return nil, fmt.Errorf("所选数据为空值，请检查完整响应")
	}
	return nil, fmt.Errorf("请选择对象或对象数组")
}

func headings(rows []object, cols string) ([]string, error) {
	if cols != "" {
		list := strings.Split(cols, ",")
		for i, col := range list {
			list[i] = strings.TrimSpace(col)
			if list[i] == "" || slices.Contains(list[:i], list[i]) {
				return nil, fmt.Errorf("列名为空或重复")
			}
			if len(rows) > 0 && !slices.ContainsFunc(rows, func(r object) bool { _, ok := field(r, list[i]); return ok }) {
				return nil, fmt.Errorf("找不到列 %s，请检查原始 JSON", list[i])
			}
		}
		return list, nil
	}
	keys := map[string]bool{}
	for _, r := range rows {
		for k, v := range r {
			switch v.(type) {
			case []any, object:
				continue
			}
			keys[k] = true
		}
	}
	list := []string{}
	for _, k := range strings.Fields("date cutoff time code name price close change_pct pct amount up flat down total") {
		if keys[k] {
			list = append(list, k)
			delete(keys, k)
		}
	}
	n := len(list)
	for k := range keys {
		list = append(list, k)
	}
	slices.Sort(list[n:])
	if len(list) == 0 && len(rows) > 0 {
		return nil, fmt.Errorf("无可显示的标量字段，请用 --path 选择数据或读取 JSON")
	}
	return list, nil
}

func cells(s string) int {
	n := 0
	for _, r := range s {
		switch width.LookupRune(r).Kind() {
		case width.EastAsianFullwidth, width.EastAsianWide:
			n++
		}
		if !unicode.Is(unicode.Mn, r) {
			n++
		}
	}
	return n
}

func (q request) render(data []byte, out, errOut io.Writer) error {
	var root object
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	if err := dec.Decode(&root); err != nil {
		return err
	}
	if q.overview {
		root = overview(root)
		if q.format == "json" && q.columns == "" && q.path == "" && q.top == 0 && q.tail == 0 {
			return json.NewEncoder(out).Encode(root)
		}
	}
	if q.route == "pulse" && q.path == "" && q.params.Get("side") == "previous" {
		q.path = "previousRows"
	}
	rows, err := rowsOf(root, q.path)
	if err != nil {
		return err
	}
	if q.format == "table" && q.columns == "" && q.path == "" {
		q.columns = q.tableColumns(rows)
	}
	cols, err := headings(rows, q.columns)
	if err != nil {
		return err
	}
	length, start := len(rows), 0
	if q.top > 0 && q.top < length {
		rows = rows[:q.top]
	}
	if q.tail > 0 && q.tail < length {
		start = length - q.tail
		rows = rows[start:]
	}
	if q.format == "json" {
		return q.selected(out, root, rows, cols, length, start)
	}
	for _, k := range []string{"error", "unavailable", "previousError", "partialNote", "basicError", "excluded", "unknown", "sampleOnly", "directoryIncomplete", "suspensionUnknown", "feed.stale", "feed.stockError", "feed.error", "failedCoverage", "freshnessError"} {
		if v, ok := field(root, k); ok && v != nil {
			raw, _ := json.Marshal(v)
			switch string(raw) {
			case "[]", "false", "0", "\"\"":
				continue
			}
			fmt.Fprintf(errOut, "%s=%s\n", k, raw)
		}
	}
	table := q.format == "table"
	lines := [][]string{cols}
	for _, row := range rows {
		values := make([]string, len(cols))
		for j, key := range cols {
			v, _ := field(row, key)
			switch x := v.(type) {
			case nil:
				if table {
					values[j] = "—"
				}
			case string:
				values[j] = x
			default:
				b, _ := json.Marshal(v)
				values[j] = string(b)
			}
		}
		lines = append(lines, values)
	}
	if !table {
		if len(cols) == 0 {
			return fmt.Errorf("没有可导出的行，请用 --columns 指定表头")
		}
		return csv.NewWriter(out).WriteAll(lines)
	}
	if len(rows) == 0 {
		_, err = fmt.Fprintln(out, "无记录")
		return err
	}
	var buf strings.Builder
	for _, k := range []string{"date", "cutoff", "anchor", "at", "count", "offset"} {
		if v, ok := root[k]; ok && v != nil && v != "" && !slices.Contains(cols, k) {
			fmt.Fprintf(&buf, "%s=%v  ", k, v)
		}
	}
	if len(rows) < length {
		fmt.Fprintf(&buf, "显示 %d–%d / %d", start+1, start+len(rows), length)
	}
	if buf.Len() > 0 {
		buf.WriteByte('\n')
	}
	widths := make([]int, len(cols))
	for _, row := range lines {
		for j, v := range row {
			row[j] = strings.Map(func(r rune) rune {
				if unicode.IsControl(r) {
					return ' '
				}
				return r
			}, v)
			widths[j] = max(widths[j], cells(row[j]))
		}
	}
	for _, row := range lines {
		for j, v := range row {
			buf.WriteString(v)
			if j+1 < len(cols) {
				buf.WriteString(strings.Repeat(" ", widths[j]-cells(v)+2))
			}
		}
		buf.WriteByte('\n')
	}
	_, err = io.WriteString(out, buf.String())
	return err
}
