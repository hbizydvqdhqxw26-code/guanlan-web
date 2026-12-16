package cli

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

type request struct {
	addr, route, format, path, columns string
	top, tail                          int
	overview, scan, quote              bool
	timeout                            time.Duration
	params                             url.Values
}

var codePattern = regexp.MustCompile("(?i)^[0-9]{6}([.](SH|SZ|BJ))?$")
var shortBoard = regexp.MustCompile("(?i)^BK[0-9]+$")

func parse(args []string, addr string, web bool) (request, string, error) {
	q := request{addr: addr, format: "json", params: url.Values{}}
	opts := map[string]string{}
	help, version := len(args) == 0, false
	for len(args) > 0 {
		arg := args[0]
		args = args[1:]
		switch arg {
		case "-h", "--help":
			help = true
			continue
		case "-v", "--version":
			version = true
			continue
		case "-f":
			arg = "--format"
		}
		if arg == "help" && q.route == "" {
			help = true
			continue
		}
		flag := strings.HasPrefix(arg, "--")
		k, v, eq := strings.Cut(strings.TrimPrefix(arg, "--"), "=")
		if !flag && !eq {
			if q.route == "" {
				q.route = arg
				continue
			}
			if q.route == "quote" {
				k, v = "code", arg
			} else {
				return q, "", fmt.Errorf("参数 %q 请写成 --字段 值 或 字段=值", arg)
			}
		} else if !eq {
			if len(args) == 0 || strings.HasPrefix(args[0], "--") || args[0] == "-h" {
				return q, "", fmt.Errorf("--%s 缺少值", k)
			}
			v = args[0]
			args = args[1:]
		}
		if k == "" || strings.TrimSpace(v) == "" && k != "q" {
			return q, "", fmt.Errorf("参数名或值为空，请查看 --help")
		}
		if _, ok := opts[k]; ok || q.params.Has(k) {
			return q, "", fmt.Errorf("参数 %s 重复", k)
		}
		switch k {
		case "port", "timeout", "format", "columns", "path", "top", "tail":
			opts[k] = v
		default:
			q.params.Set(k, v)
		}
	}
	if version {
		if q.route != "" || len(opts)+len(q.params) != 0 || help {
			return q, "", errors.New("--version 请单独使用")
		}
		name := "guanlan-cli"
		if web {
			name = "guanlan-web"
		}
		return q, name + " " + Version() + "\n", nil
	}
	if help {
		if h := Help(addr, web, q.route); h != "" {
			return q, h, nil
		}
	}
	s, ok := lookup(q.route)
	if !ok {
		return q, "", fmt.Errorf("未知命令 %q，请用 --help 查看可用命令", q.route)
	}
	if v, ok := opts["port"]; ok {
		n, e := strconv.Atoi(v)
		if e != nil || n < 1 || n > 65535 || strconv.Itoa(n) != v || addr != DefaultAddress {
			return q, "", errors.New("端口必须为 1 到 65535 的整数，隔离验收端口不能覆盖")
		}
		q.addr = "127.0.0.1:" + v
	}
	if f, ok := opts["format"]; ok {
		if f != "json" && f != "table" && f != "csv" {
			return q, "", errors.New("--format 支持 json、table 或 csv")
		}
		q.format = f
	}
	q.columns, q.path = opts["columns"], opts["path"]
	for key, dest := range map[string]*int{"top": &q.top, "tail": &q.tail} {
		if v, ok := opts[key]; ok {
			n, e := strconv.Atoi(v)
			if e != nil || n <= 0 {
				return q, "", fmt.Errorf("--%s 必须为正整数", key)
			}
			*dest = n
		}
	}
	if q.tail > 0 && q.top > 0 {
		return q, "", errors.New("--top 与 --tail 只能选一个")
	}
	if q.params.Has("save") && opts["port"] != "" {
		return q, "", errors.New("保存研究截面不能覆盖端口")
	}
	if v, ok := opts["timeout"]; ok {
		n, e := strconv.Atoi(v)
		if e != nil || n < 1 || n > 86400 {
			return q, "", errors.New("--timeout 有效范围为 1 至 86400 秒")
		}
		q.timeout = time.Duration(n) * time.Second
	}
	err := q.validate(s, web)
	return q, "", err
}

func (q *request) validate(s spec, web bool) error {
	p := q.params
	// Board lists expose BK codes, while the membership API expects the venue suffix.
	if shortBoard.MatchString(p.Get("board")) {
		p.Set("board", strings.ToUpper(p.Get("board"))+".DC")
	}
	// Server validates table formulas, custom field names and numeric filters.
	saving := web && s.name == "archive" && p.Get("save") == "1"
	if saving && q.project() {
		return errors.New("保存研究截面需保留完整 JSON")
	}
	if s.name == "scan" {
		q.scan = true
		if p.Has("view") {
			return errors.New("scan 固定使用证券表，不接受 view")
		}
		q.route = "screen"
		p.Set("view", "table")
		if !p.Has("fields") {
			p.Set("fields", "code,name,price,change_pct,amount,turnover,volume_ratio,suspended")
		}
		if !p.Has("limit") && !p.Has("whole") {
			switch {
			case q.tail > 0 && !p.Has("offset"):
				p.Set("whole", "1")
			case q.top > 20:
				p.Set("limit", strconv.Itoa(q.top))
			default:
				p.Set("limit", "20")
			}
		}
	}
	if !saving && !(q.route == "screen" && p.Get("view") == "table") {
		for k := range p {
			if slices.Contains(strings.Fields(s.keys), k) {
				continue
			}
			if s.name == "screen" {
				if (strings.HasPrefix(k, "min") || strings.HasPrefix(k, "max")) && slices.Contains(strings.Fields("pct amount turn level close amplitude cap ratio pe ret5 vol5"), k[3:]) {
					continue
				}
				if p.Get("view") == "validate" && (k == "formulas" || k == "definition") {
					continue
				}
			}
			return fmt.Errorf("%s 不支持参数 %s，请查看 %s --help", s.name, k, s.name)
		}
	}
	if s.name == "screen" && !slices.Contains([]string{"", "table", "conditions", "functions", "validate"}, p.Get("view")) {
		return errors.New("请用 screen --help 查看有效的 view")
	}
	if p.Has("direction") && p.Get("direction") != "in" && p.Get("direction") != "out" {
		return errors.New("direction 仅支持 in 或 out")
	}
	switch s.name {
	case "pulse":
		if p.Has("side") && (p.Get("panels") != "1" || !slices.Contains([]string{"previous", "today"}, p.Get("side"))) {
			return errors.New("分日查询请使用 pulse --panels 1 --side today 或 previous")
		}
	case "overview":
		q.route = "observe"
		q.overview = true
		p.Set("panels", "1")
	case "boards", "members":
		q.route = "desk"
		p.Set("view", s.name)
		if s.name == "members" && !p.Has("board") {
			return errors.New("请指定 --board BK1033.DC 等板块代码")
		}
		if s.name == "boards" && !p.Has("group") {
			p.Set("group", "industry")
		}
	case "quote":
		q.quote = true
		if p.Has("code") == p.Has("codes") {
			return errors.New("请指定一个或多个代码，如 quote 300750.SZ,000001.SZ")
		}
		codes := strings.Split(p.Get("code")+p.Get("codes"), ",")
		for i, v := range codes {
			codes[i] = strings.ToUpper(strings.TrimSpace(v))
			if !codePattern.MatchString(codes[i]) {
				return fmt.Errorf("证券代码 %q 无效，示例 300750.SZ", v)
			}
		}
		q.route = "screen"
		p.Del("code")
		p.Set("codes", strings.Join(codes, ","))
		p.Set("view", "table")
		p.Set("whole", "1")
		p.Set("fields", "code,name,price,change_pct,amount,suspended,priceSource,tradeTime")
	}
	return nil
}

func (q request) execute() ([]byte, int, error) {
	started := time.Now()
	route := q.route
	if route == "doctor" {
		route = "stats"
	}
	method := http.MethodGet
	if route == "archive" && q.params.Get("save") == "1" {
		method = http.MethodPost
	}
	if q.timeout == 0 {
		q.timeout = 120 * time.Second
		if method == http.MethodPost || route == "screen" && q.params.Has("formulas") {
			q.timeout = time.Hour
		}
		if q.route == "doctor" {
			q.timeout = 5 * time.Second
		}
	}
	c := &http.Client{Timeout: q.timeout, Transport: &http.Transport{DisableKeepAlives: true}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	base := "http://" + q.addr
	req, err := http.NewRequest(method, base+"/api/"+route, nil)
	if err != nil {
		return nil, 3, err
	}
	req.URL.RawQuery = q.params.Encode()
	if method == http.MethodPost {
		req.Header.Set("X-Guanlan", "archive")
		req.Header.Set("Origin", base)
	}
	r, err := c.Do(req)
	if err != nil {
		if e, ok := err.(*url.Error); ok && e.Timeout() {
			return nil, 3, fmt.Errorf("连接 %s 超时，可用 --timeout 增加秒数", base)
		}
		return nil, 3, fmt.Errorf("无法连接 %s，请检查端口或在服务目录运行 start.cmd", base)
	}
	defer r.Body.Close()
	b, err := io.ReadAll(r.Body)
	if err != nil {
		return nil, 3, fmt.Errorf("未完整读取 %s 的响应，请检查网络或 --timeout", base)
	}
	b = bytes.TrimSpace(b)
	kind, _, _ := strings.Cut(r.Header.Get("Content-Type"), ";")
	if !strings.EqualFold(strings.TrimSpace(kind), "application/json") || !json.Valid(b) || b[0] != '{' {
		return nil, 3, fmt.Errorf("%s 未返回观澜 JSON 对象（HTTP %d），请检查端口", base, r.StatusCode)
	}
	if r.StatusCode != http.StatusOK {
		return b, 1, nil
	}
	if route == "stats" {
		var st struct {
			PID         int
			Help, Build string
			Feed        object
		}
		if json.Unmarshal(b, &st) != nil || st.PID <= 0 || st.Feed == nil || !strings.Contains(st.Help, "观澜 Web") || !strings.Contains(st.Help, base) {
			return nil, 3, fmt.Errorf("%s 服务标识不匹配，请核对观澜 Web 端口", base)
		}
		if q.route == "doctor" {
			result := map[string]any{"connected": true, "service": "guanlan-web", "address": base, "pid": st.PID, "date": st.Feed["date"], "stage": st.Feed["stage"], "sync": st.Feed["sync"], "feedAvailable": st.Feed["available"] == true, "clientBuild": Version(), "isolated": strings.HasPrefix(st.Help, "隔离验收"), "feed": feedSummary(st.Feed)}
			if st.Build != "" {
				result["serverBuild"] = st.Build
			}
			b, err = json.Marshal(result)
		}
	}
	if q.scan || q.quote {
		b = q.freshness(b, q.timeout-time.Since(started))
	}
	return b, 0, err
}

// The deployed securities table can retain the last successful batch when
// only an index advances. An individual updated flag cannot prove freshness.
// /stats reads process state only. Never attach a different frame's evidence.
func (q request) freshness(b []byte, remaining time.Duration) []byte {
	var header struct {
		Live bool
		At   string
		Feed object
	}
	if json.Unmarshal(b, &header) != nil || !header.Live {
		return b
	}
	status := header.Feed
	if status == nil && remaining > 0 {
		check := request{addr: q.addr, route: "doctor", timeout: min(remaining, 2*time.Second)}
		if data, rc, err := check.execute(); err == nil && rc == 0 {
			var state struct{ Feed object }
			if json.Unmarshal(data, &state) == nil {
				status = state.Feed
			}
		}
	}
	// Preserve prices, large integers, and explicitly missing values verbatim.
	var result map[string]json.RawMessage
	if json.Unmarshal(b, &result) != nil {
		return b
	}
	delete(result, "feed")
	result["current"] = json.RawMessage("false")
	if header.At == "" || status["at"] != header.At || status["available"] != true {
		result["freshnessError"], _ = json.Marshal("未能确认同一行情版本的状态，请重新读取总览与名单")
	} else {
		result["feed"], _ = json.Marshal(feedSummary(status))
		if status["stale"] == false {
			result["current"] = json.RawMessage("true")
		}
	}
	data, _ := json.Marshal(result)
	return data
}

// Run keeps the original Web command's JSON error channel for existing pipelines.
// The standalone client reserves stdout for results and never starts a service.
func Run(args []string, addr string, web bool, out, errOut io.Writer) int {
	q, local, err := parse(args, addr, web)
	if err != nil {
		return fail(errOut, 2, err)
	}
	if local != "" {
		if _, err = io.WriteString(out, local); err != nil {
			return fail(errOut, 1, err)
		}
		return 0
	}
	b, rc, err := q.execute()
	if err != nil {
		return fail(errOut, rc, err)
	}
	if rc != 0 {
		if !web {
			out = errOut
		}
	} else if q.project() {
		if err = q.render(b, out, errOut); err != nil {
			return fail(errOut, 1, err)
		}
		return 0
	}
	if _, err = out.Write(append(b, '\n')); err != nil {
		return fail(errOut, 1, err)
	}
	return rc
}

func fail(w io.Writer, code int, err error) int {
	_ = json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
	return code
}
