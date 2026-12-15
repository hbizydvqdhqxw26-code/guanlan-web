package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"maps"
	"net/http"
	"os"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type params map[string]string
type obj map[string]any
type table struct {
	Received string `json:"received,omitempty"`
	failures map[string]string
	totals   map[string]minutePoint
	rawTimes map[string]string
	Fields   []string
	Items    [][]any
	Has_more bool
}

func toJSON(v any) []byte {
	b, e := json.Marshal(v)
	if e != nil {
		panic(e)
	}
	return b
}

const dailyFields = "ts_code,trade_date,open,high,low,close,pre_close,pct_chg,vol,amount"
const basicFields = "ts_code,trade_date,turnover_rate,volume_ratio,pe_ttm,pb,total_mv,circ_mv"

// Only accept an existing direct Tushare HTTPS URL. Never follow links or forward other credentials.
var apiKey = strings.TrimSpace(os.Getenv("TUSHARE_TOKEN"))

func configure(path string) error {
	if override := strings.TrimSpace(os.Getenv("GUANLAN_TUSHARE_TOKEN")); override != "" {
		apiKey = override
		return nil
	}
	if path != "" {
		b, e := os.ReadFile(path)
		if e != nil {
			return e
		}
		re := regexp.MustCompile(`(?m)^\s*url\s*=\s*["']https://api\.tushare\.pro/mcp/\?token=([a-zA-Z0-9_-]{32,128})["']`)
		m := re.FindAllSubmatch(b, -1)
		if len(m) == 1 {
			apiKey = string(m[0][1])
		} else if len(m) > 1 {
			return fmt.Errorf("检测到多份配置，请用 GUANLAN_TUSHARE_TOKEN 明确指定")
		}
	}
	if apiKey == "" {
		return fmt.Errorf("请设置 GUANLAN_TUSHARE_TOKEN 或 TUSHARE_TOKEN")
	}
	return nil
}

var netCalls atomic.Int64
var client = &http.Client{Timeout: 25 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
var slots = make(chan struct{}, 5)

// Leave room for both synchronous legs of a market observation.
// Admission is before slots: a backlog must not itself hold network capacity.
var otherTransfers = make(chan struct{}, cap(slots)-2)

type requestTime struct {
	Calls, QueueUs, NetworkUs, DecodeUs int64
}

var requestTimings = struct {
	sync.Mutex
	sums map[string]requestTime
}{sums: map[string]requestTime{}}

func providerTimes() map[string]requestTime {
	requestTimings.Lock()
	defer requestTimings.Unlock()
	return maps.Clone(requestTimings.sums)
}

func request(name string, p params, fields string) (table, error) {
	var out struct {
		Code int
		Msg  string
		Data table
	}
	key := apiKey
	if key == "" {
		return table{}, fmt.Errorf("本机未设置 TUSHARE_TOKEN")
	}
	payload := toJSON(obj{"api_name": name, "params": p, "fields": fields, "token": key})
	queued := time.Now()
	stream.mu.RLock()
	reserve := name != "rt_k" && name != "rt_idx_k" && stream.state["phase"] == "盘中"
	stream.mu.RUnlock()
	if reserve {
		otherTransfers <- struct{}{}
	}
	slots <- struct{}{}
	sent := time.Now()
	netCalls.Add(1)
	apiAttempts.add(name)
	r, e := client.Post("https://api.tushare.pro", "application/json", bytes.NewReader(payload))
	var data []byte
	if e == nil {
		if r.StatusCode != 200 {
			e = fmt.Errorf("HTTP %d", r.StatusCode)
		} else {
			data, e = io.ReadAll(io.LimitReader(r.Body, (48<<20)+1))
			if len(data) > 48<<20 {
				e = fmt.Errorf("%s 响应过大", name)
			}
		}
		r.Body.Close()
	}
	received := time.Now()
	<-slots
	if reserve {
		<-otherTransfers
	}
	if e == nil {
		e = json.Unmarshal(data, &out)
	}
	decoded := time.Now()
	requestTimings.Lock()
	s := requestTimings.sums[name]
	s.Calls++
	s.QueueUs += sent.Sub(queued).Microseconds()
	s.NetworkUs += received.Sub(sent).Microseconds()
	s.DecodeUs += decoded.Sub(received).Microseconds()
	requestTimings.sums[name] = s
	requestTimings.Unlock()
	if e != nil {
		return table{}, fmt.Errorf("%s %w", name, e)
	}
	if out.Code != 0 {
		return table{}, fmt.Errorf("%s %d %s", name, out.Code, strings.ReplaceAll(out.Msg, key, "***"))
	}
	return out.Data, nil
}
