package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const handoffDay = "20261214"
const handoffPrev = "20261211"

var closeTimes = []string{"14:59", "15:00", "15:02", "15:10", "15:15", "15:20", "15:30", "15:40", "16:00", "16:10", "16:15"}

// Only the upstream transport and Shanghai clock are controlled.
type closingSource struct {
	identityTables
	step, hot, minuteOffset atomic.Int32
	shuffled                bool
	outage, lateTick        atomic.Bool
}

func (s *closingSource) clock() time.Time {
	t, _ := time.ParseInLocation("20060102 15:04", handoffDay+" "+closeTimes[s.step.Load()], sh)
	if s.step.Load() == 0 && s.lateTick.Load() {
		return t.Add(39 * time.Second)
	}
	return t.Add(time.Duration(s.minuteOffset.Load())*time.Minute + 20*time.Second)
}
func (s *closingSource) RoundTrip(req *http.Request) (*http.Response, error) {
	if req.Method == "GET" {
		return nil, fmt.Errorf("no Beijing fixture")
	}
	b, _ := io.ReadAll(req.Body)
	req.Body.Close()
	req.Body = io.NopCloser(bytes.NewReader(b))
	var call struct {
		Name   string `json:"api_name"`
		Params params
		Fields string
	}
	if err := json.Unmarshal(b, &call); err != nil {
		return nil, err
	}
	k := s.step.Load()
	day := handoffDay
	code := call.Params["ts_code"]
	var rows [][]any
	a, pool, minute, index, funds := int32(3), int32(4), int32(5), int32(7), int32(3)
	if s.shuffled {
		index, minute, pool, a, funds = 3, 4, 5, 7, 4
	}
	if s.outage.Load() {
		switch call.Name {
		case "daily", "index_daily", "moneyflow_dc", "limit_list_d", "stk_mins":
			return nil, fmt.Errorf("maintenance outage")
		}
	}
	switch call.Name {
	case "rt_k":
		s.hot.Add(1)
		tm, px := "14:59:00", 202.
		if k < 2 && s.lateTick.Load() {
			tm = "14:59:35"
		}
		if k >= 2 {
			tm, px = "15:00:00", 203.
		}
		if k >= 4 {
			tm, px = "15:00:00", 204.
		}
		if k == 0 && s.minuteOffset.Load() < 0 {
			tm = s.clock().Format("15:04") + ":00"
		}
		x := stockInput(stockA, tm, 10.7, 11.)
		y := stockInput(stockB, tm, px, px)
		x[1], y[1] = "平安银行", "宁德时代"
		rows = [][]any{x, y}
	case "rt_idx_k":
		tm, px := "14:59:00", 4000.
		if k >= 2 {
			tm, px = "15:00:00", 4001.23
		}
		if k == 0 && s.minuteOffset.Load() < 0 {
			tm = s.clock().Format("15:04") + ":00"
		}
		for _, c := range []string{"000001.SH", "399001.SZ", "399006.SZ", "000688.SH", "399106.SZ"} {
			rows = append(rows, []any{c, iso(day) + " " + tm, 4001.23, px, 1234.})
		}
	case "daily":
		if call.Params["trade_date"] != day {
			break
		}
		if k >= a {
			rows = append(rows, []any{stockA, day, 10., 11., 10., 11., 10., 10., 100., 110.})
		}
		if k >= 8 {
			px := 205.
			if k >= 9 {
				px = 208.
				rows = nil
			}
			rows = append(rows, []any{stockB, day, 201., 210., 200., px, 200., 0., 123., 125.})
		}
	case "idx_mins":
		if code == "000001.SH" && k >= 3 && call.Fields == chartMinuteFields && strings.HasPrefix(call.Params["end_date"], iso(day)) {
			rows = [][]any{{code, iso(day) + " 14:58:00", nil, nil, nil, 3998., nil, nil}}
		}
	case "index_daily":
		if call.Params["end_date"] == day && k >= index && call.Fields == indexRequest(code, day).fields {
			rows = [][]any{{code, handoffPrev, 4001.23, 0.}, {code, day, 4002.50, 0.0317}}
			if strings.HasSuffix(call.Fields, ",amount") {
				for i := range rows {
					rows[i] = append(rows[i], nil)
				}
			}
		}
	case "limit_list_d":
		if call.Params["trade_date"] == handoffPrev {
			rows = [][]any{{handoffPrev, stockA, "平安银行", 10., 3., nil, "093200", nil, 1., 1., "U"}, {handoffPrev, stockB, "宁德时代", 20., 3., nil, "093200", nil, 1., 1., "U"}}
		}
		if call.Params["trade_date"] == day && k >= pool {
			rows = [][]any{{day, stockA, "平安银行", 10., 3., nil, "093200", nil, 1., 2., "U"}}
		}
	case "dc_member":
		rows = [][]any{{call.Params["trade_date"], "BK1033.DC", stockB}}
	case "dc_index":
		rows = [][]any{{"BK1033.DC", call.Params["trade_date"], "电池", "宁德时代", stockB, 1., 1., 0., "概念板块", "东财二级行业"}}
	case "moneyflow_dc":
		if call.Params["trade_date"] == handoffPrev {
			rows = [][]any{{call.Params["trade_date"], stockB, "宁德时代", 1., 100., 1., 1.}}
		}
		if call.Params["trade_date"] == day && k >= funds {
			rows = [][]any{{day, stockB, "宁德时代", 2., 4321., 3., 1.}}
		}
	case "rt_min_daily":
		if code == stockA && k == 0 {
			rows = [][]any{{code, "1MIN", iso(day) + " 14:59:00", 10.7, 10.7, 10.7, 10.7, 100., 1070.}}
		}
		if code == stockB && k == 0 {
			for _, clock := range sessionKeys(1, "14:58") {
				rows = append(rows, []any{code, "1MIN", iso(day) + " " + clock + ":00", 202., 202., 202., 202., 0., 0.})
			}
			rows = append(rows, []any{code, "1MIN", iso(day) + " 14:59:00", 202., 202., 202., 202., 100., 20200.})
		}
	case "stk_mins":
		if k >= minute && code == stockB && call.Params["freq"] == "1min" && call.Params["end_date"] == iso(day)+" 15:00:00" {
			px := 205.
			if k >= 10 {
				px = 208.
			}
			for _, clock := range sessionKeys(1, "14:58") {
				rows = append(rows, []any{code, iso(day) + " " + clock + ":00", 202., 202., 202., 202., 0., 0.})
			}
			rows = append(rows, []any{code, iso(day) + " 14:59:00", 202., 202., 202., 202., 100., 20200.}, []any{code, iso(day) + " 15:00:00", px, px, px, px, 100., px * 100})
		}
	default:
		return s.identityTables.RoundTrip(req)
	}
	return identityTables{call.Name: table{Items: rows}}.RoundTrip(req)
}

func TestCloseChain(t *testing.T) {
	for _, shuffle := range []bool{false, true} {
		t.Run(fmt.Sprintf("shuffled=%v", shuffle), func(t *testing.T) {
			src := &closingSource{identityTables: identitySample(t, handoffDay), shuffled: shuffle}
			src.identityTables["trade_cal"] = table{Items: [][]any{{"20261210"}, {handoffPrev}, {handoffDay}}}
			src.identityTables["stock_st"] = table{Items: [][]any{{"600001.SH", handoffDay}}}
			src.identityTables["stock_basicL"].Items[0][1] = "宁德时代"
			delete(mem, "pools"+handoffDay)
			client.Transport = src
			savedClock := now
			now = src.clock
			reset := func() {
				stream.frames = nil
				stream.window = nil
				stream.tape = nil
				stream.inputs = liveInputs{}
				stream.state = obj{}
				stream.version = 0
				stream.delay = 0
				stream.revision = 0
				stream.minuteRevision = 0
				minuteCache.Lock()
				minuteCache.slots = nil
				minuteCache.Unlock()
				stream.lastSync = time.Time{}
				settlement = closeBook{}
			}
			reset()
			oldArchive := stream.archive
			stream.archive = &tapeLog{}
			defer func() { now = savedClock; reset(); stream.archive = oldArchive }()
			advance := func(k int) {
				src.step.Store(int32(k))
				stream.step()
				stream.maintain()
			}
			// Exercise the entire handoff, including minutes between publications.
			sweep := func(offset int) {
				src.minuteOffset.Store(int32(offset))
				stream.step()
				stream.maintain()
				state, err := query("observe", nil)
				if err != nil {
					t.Fatal(src.clock(), err)
				}
				v := state.(obj)
				if numeric(v["market"].(obj)["total"]) != 2 || v["indices"].([]obj)[0]["close"] == nil {
					t.Fatal(src.clock(), "lost current facts")
				}
				t.Log("continuous", src.clock().Format("15:04"))
			}
			if os.Getenv("GUANLAN_CLOSE_BROWSER") != "1" {
				sweep(-2)
				sweep(-1)
				src.minuteOffset.Store(0)
			}
			advance(0)
			www, _ := fs.Sub(assets, "frontend-react/dist")
			mux := http.NewServeMux()
			mux.HandleFunc("GET /api/", api)
			mux.HandleFunc("POST /api/archive", api)
			mux.HandleFunc("GET /api/versions", versions)
			mux.Handle("GET /", http.FileServerFS(www))
			mux.HandleFunc("POST /tick", func(w http.ResponseWriter, r *http.Request) {
				src.lateTick.Store(true)
				stream.step()
				w.Write(toJSON(feedStatus()))
			})
			mux.HandleFunc("POST /advance", func(w http.ResponseWriter, r *http.Request) {
				k, e := strconv.Atoi(r.URL.Query().Get("step"))
				if e != nil || k != int(src.step.Load())+1 || k >= len(closeTimes) {
					w.WriteHeader(400)
					return
				}
				advance(k)
				w.Write(toJSON(feedStatus()))
			})
			server := httptest.NewServer(mux)
			defer server.Close()
			if os.Getenv("GUANLAN_CLOSE_BROWSER") == "1" {
				exe := filepath.Join(t.TempDir(), "guanlan.exe")
				build := exec.Command("go", "build", "-ldflags", "-X main.port="+strings.Split(server.URL, ":")[2], "-o", exe, ".")
				if b, e := build.CombinedOutput(); e != nil {
					t.Fatal(e, string(b))
				}
				cmd := exec.Command("node", "close_chain.cjs", server.URL, fmt.Sprint(shuffle), exe)
				b, e := cmd.CombinedOutput()
				t.Log(string(b))
				if e != nil {
					t.Fatal(e)
				}
				return
			}
			get := func(path string) obj {
				t.Helper()
				resp, e := http.Get(server.URL + "/api/" + path)
				if e != nil {
					t.Fatal(e)
				}
				defer resp.Body.Close()
				var v obj
				if err := json.NewDecoder(resp.Body).Decode(&v); err != nil || resp.StatusCode != 200 {
					t.Fatalf("%s %s %v %v", src.clock(), path, err, v["error"])
				}
				return v
			}
			var calls int32
			for k, tm := range closeTimes {
				if k > 0 {
					if k <= 6 {
						gap := (clockSec(tm+":00") - clockSec(closeTimes[k-1]+":00")) / 60
						for i := 1; i < gap; i++ {
							sweep(i)
						}
						src.minuteOffset.Store(0)
					}
					advance(k)
				}
				if k == 1 {
					if m, e := minuteObservation(handoffDay, stockB, "15:00", false, true); e != nil || m["minuteClose"] != 202. || m["minuteTime"] != iso(handoffDay)+" 14:59:00" || m["officialClose"] != nil {
						t.Fatal("replay must reuse actual minutes only")
					}
				}
				snap := get("observe")
				meta := snap["observation"].(map[string]any)
				if k == 0 && (meta["kind"] != "original" || meta["acquiredAt"] != iso(handoffDay)+" 14:59:20.000" || meta["marketAt"] != iso(handoffDay)+" 14:59:00") {
					t.Fatal("live clocks", meta)
				}
				if k >= 9 && (meta["kind"] != "close" || meta["acquiredAt"] != iso(handoffDay)+" 16:10:20" || meta["marketAt"] != iso(handoffDay)+" 15:00:00") {
					t.Fatal("formal clocks", meta)
				}
				prices := get("desk?view=stocks")["rows"].([]any)
				stocks := map[string]obj{}
				for _, v := range prices {
					r := v.(map[string]any)
					stocks[str(r["code"])] = r
				}
				m := get("desk?view=minute&code=" + stockB)
				ix := snap["indices"].([]any)[0].(map[string]any)
				sent := snap["emotion"].(map[string]any)
				if k == 6 {
					calls = src.hot.Load()
				}
				if k >= 6 && calls != src.hot.Load() {
					t.Fatal("hot polling continued", tm)
				}
				formalA := !shuffle && k >= 3 || shuffle && k >= 7
				gotPool := !shuffle && k >= 4 || shuffle && k >= 5
				history := !shuffle && k >= 5 || shuffle && k >= 4
				finalIndex := !shuffle && k >= 7 || shuffle && k >= 3
				wantA, wantB, wantI, wantMinute := 10.7, 202., 4000., 202.
				if k >= 2 {
					wantB, wantI = 203, 4001.23
				}
				if k >= 4 {
					wantB = 204
				}
				if k >= 8 {
					wantB = 205
				}
				if k >= 9 {
					wantB = 208
				}
				if formalA {
					wantA = 11
				}
				if finalIndex {
					wantI = 4002.5
				}
				if history {
					wantMinute = 205
				}
				if k >= 10 {
					wantMinute = 208
				}
				if stocks[stockA]["final"] != formalA || stocks[stockB]["final"] != (k >= 8) || ix["final"] != finalIndex {
					t.Fatal("wrong closing authority", tm, stocks, ix["final"])
				}
				if stocks[stockA]["close"] != wantA || stocks[stockB]["close"] != wantB || ix["close"] != wantI || m["minuteClose"] != wantMinute || (sent["ztCount"] == 1.) != gotPool || sent["yztCount"] != 2. {
					t.Fatalf("%s A=%v B=%v index=%v minute=%v U=%v prior=%v", tm, stocks[stockA]["close"], stocks[stockB]["close"], ix["close"], m["minuteClose"], sent["ztCount"], sent["yztCount"])
				}
				if k > 0 && len(snap["observed"].([]any)) == 0 {
					t.Fatal("lost tape", tm)
				}
				if k >= 3 && k < 8 && formalA && snap["officialMarket"].(map[string]any)["total"] != 1. {
					t.Fatal("wrong formal sample", tm)
				}
				if gotPool && !formalA && (sent["premiumBase"] != 0. || sent["premium"] != nil) {
					t.Fatal("unpriced roster", tm)
				}
				if gotPool {
					table := get("screen?view=table&fields=code,in_zt,in_yzt,promoted,main_net&sort=code&order=asc")
					screenRows := table["rows"].([]any)
					first, second := screenRows[0].(map[string]any), screenRows[1].(map[string]any)
					if first["in_zt"] != true || first["promoted"] != true || second["in_yzt"] != true || second["promoted"] != false || second["main_net"] != 43210000. {
						t.Fatal("screen waited for a stock close", tm, first, second)
					}
				}
				if gotPool && sent["promotion"] != 50. {
					t.Fatal("promotion", tm, sent)
				}
				if gotPool && formalA && k < 8 && sent["premiumBase"] != 1. {
					t.Fatal("unpriced members counted", tm, sent)
				}
				if k >= 8 && (snap["market"].(map[string]any)["total"] != 2. || snap["market"].(map[string]any)["source"] != "Tushare daily") {
					t.Fatal("final coverage", tm)
				}
				if history {
					chart := get("chart?code=" + stockB + "&period=1&studies=%7B%22ma%22:%7B%22p1%22:2%7D%7D")
					ma := chart["series"].(map[string]any)["ma"].(map[string]any)["s1"].([]any)
					if len(ma) != 241 || ma[len(ma)-1] != (202+wantMinute)/2 {
						t.Fatal("chart MA2", tm, ma)
					}
				}
				if k >= 9 && (sent["premium"] != 7. || m["rows"].([]any)[240].(map[string]any)["avg"] != (202+wantMinute)/2) {
					t.Fatal("revision", sent, m)
				}
				wantDay, wantNet := handoffPrev, 1000000.
				if (!shuffle && k >= 3) || (shuffle && k >= 4) {
					wantDay, wantNet = handoffDay, 43210000.
				}
				for _, route := range []string{"flow", "desk?view=flow&direction=in"} {
					funds := get(route)
					row := funds["rows"].([]any)[0].(map[string]any)
					if funds["anchor"] != wantDay || funds["date"] != handoffDay || row["net"] != wantNet || row["close"] != wantB {
						t.Fatal("funds date or quote", tm, route, funds)
					}
				}
				t.Log(tm, wantA, wantB, wantI, wantMinute, sent["premiumBase"])
			}
			// A repeated partial revision and a failed repair cannot roll back the close.
			version := stream.revision
			daily := closeRequest{"daily", params{"trade_date": handoffDay}, dailyFields}
			stream.repair(handoffDay, daily)
			src.outage.Store(true)
			stream.repair(handoffDay, daily)
			if version != stream.revision {
				t.Fatal("identical or failed publication woke readers")
			}
			reset()
			clear(mem)
			stream.maintain()
			restored := get("observe")
			if restored["observation"].(map[string]any)["acquiredAt"] != iso(handoffDay)+" 16:10:20" || len(restored["observed"].([]any)) != 5 {
				t.Fatal("cold restart changed receipt or curve", restored["observation"])
			}
			if restored["market"].(map[string]any)["total"] != 2. || restored["emotion"].(map[string]any)["premium"] != 7. ||
				get("desk?view=minute&code=" + stockB)["minuteClose"] != 208. || get("flow")["rows"].([]any)[0].(map[string]any)["net"] != 43210000. {
				t.Fatal("cold repair lost accepted close", restored["closeStatus"])
			}
		})
	}
}

func TestUncertainPriorAndPartialList(t *testing.T) {
	// A missing name in a partial list has no inferred board number.
	f := frame{date: handoffDay, priorError: "partial", rows: []quote{{Code: stockA, Close: 11, Prev: 10, Pct: 10}, {Code: stockB, Close: 240, Prev: 200, Pct: 20}}}
	f.enrich([]poolRow{{C: "000001", Lbc: 1}}, table{Items: [][]any{{stockA, handoffDay, nil, 11., 9.}, {stockB, handoffDay, nil, 240., 160.}}})
	if f.rows[1].Level != 0 || f.sent["height"] != nil || f.sent["knownHeight"] != 2 || f.sent["heightCount"] != 1 {
		t.Fatal(f.sent)
	}
	p := poolSet{Rows: map[string][]poolRow{"zt": {{C: "000001", Lbc: 2}}}, PoolError: "partial"}
	attachPrior(&p, []poolRow{{C: "000001", Lbc: 1}, {C: "300750", Lbc: 1}}, map[string]float64{stockA: 0})
	result := poolSummary(handoffDay, p)
	if result["promotionBase"] != 1 || result["promotion"] != 100. || result["premiumBase"] != 1 || result["premium"] != 0. || result["yzt"].([]obj)[1]["promoted"] != nil {
		t.Fatal(result)
	}
}
