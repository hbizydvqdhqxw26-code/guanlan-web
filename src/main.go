package main

import (
	"compress/gzip"
	"context"
	"embed"
	"errors"
	"fmt"
	"guanlanweb/internal/cli"
	"io/fs"
	"log"
	"maps"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"
)

var port = "17866"
var addr = "127.0.0.1:" + port
var help = cli.Help(addr, true, "")
var buildVersion = cli.Version()

//go:embed all:frontend-react/dist
var assets embed.FS
var validCode = regexp.MustCompile(`^[0-9]{6}\.(SH|SZ|BJ)$`)

func query(route string, p url.Values) (any, error) {
	if route == "watch" {
		switch {
		case p.Has("members"):
			return queryMembers(p)
		case p.Has("changes"):
			return boardHistory(p.Get("changes"), p.Get("cursor"), strings.ToUpper(p.Get("code")))
		case p.Has("definition"):
			return readDefinition(p.Get("definition"))
		}
	}
	if route == "archive" {
		return archiveQuery(p)
	}
	if route == "screen" {
		switch p.Get("view") {
		case "functions":
			return screenFunctions()
		case "validate":
			return formulaInfo(p.Get("formulas"), p.Get("definition"))
		}
	}
	tableView := route == "screen" && p.Get("view") == "table"
	if p.Has("until") && !tableView && !slices.Contains([]string{"observe", "cycle", "pulse", "trend", "market", "indices", "sentiment", "minute", "desk", "chart", "stock"}, route) {
		return nil, fmt.Errorf("该接口不支持截止时点")
	}

	if route == "screen" && p.Get("view") == "conditions" {
		return tableConditions(), nil
	}
	if route == "watch" && p.Get("list") == "1" {
		return watchTransaction(nil)
	}
	if route == "stats" {
		var m runtime.MemStats
		runtime.ReadMemStats(&m)
		return obj{"feed": stream.stats(), "httpReads": webReads.snapshot(), "datasets": datasetReads.snapshot(), "tushare": apiAttempts.snapshot(), "tushareTiming": providerTimes(), "rawCache": rawHits.snapshot(), "pid": os.Getpid(), "build": buildVersion, "heapMiB": round(float64(m.HeapAlloc)/1048576, 2), "external": netCalls.Load(), "diskHits": reads.Load(), "memoryHits": hits.Load(), "joined": joins.Load(), "computations": builds.Load(), "help": help}, nil
	}
	code := full(strings.ToUpper(p.Get("code")))
	if code != "" && !validCode.MatchString(code) {
		return nil, fmt.Errorf("证券代码须为 6 位或 Tushare 格式")
	}
	if (route == "stock" || route == "minute" || route == "papers" || route == "book") && code == "" {
		return nil, fmt.Errorf("请指定证券 code")
	}
	if route == "feed" {
		if p.Has("date") {
			return nil, fmt.Errorf("共享行情只支持当前版本")
		}
		v := feedReport(code)
		if p.Has("asof") && p.Get("asof") != v["at"] {
			return nil, fmt.Errorf("共享行情版本已更新，请刷新")
		}
		return v, nil
	}
	if route == "live" {
		if p.Get("date") != "" {
			return nil, fmt.Errorf("最新行情不支持历史日")
		}
		return live()
	}
	if route == "book" {
		if p.Get("date") != "" {
			return nil, fmt.Errorf("盘口仅支持最新快照")
		}
		return book(code)
	}
	dates, e := calendar()
	if e != nil {
		return nil, e
	}
	if route == "calendar" {
		s := session(dates)
		if s["phase"] == "已收盘" && p.Get("clock") != "1" {
			s["closeStatus"], _ = closing(dates[0])
		}
		return s, nil

	}
	day := strings.ReplaceAll(p.Get("date"), "-", "")
	if route == "chart" {
		return chartQuery(dates, day, code, p)
	}
	if route == "indicators" {
		return chartCatalog()
	}
	if route == "desk" {
		return workQuery(dates, day, p)
	}
	if route == "market" || route == "indices" || route == "sentiment" {
		if p.Has("group") {
			return nil, fmt.Errorf("分组请使用 observe")
		}
		if day == "" {
			day = dates[0]
		}
		if p.Get("mode") == "live" && !p.Has("date") {
			day = ""
		}
		if day == today() || p.Has("until") || p.Has("mode") {
			v, e := observeAt(dates, day, p, route == "indices")
			if e != nil {
				return nil, e
			}
			if route == "indices" {
				return obj{"date": v["date"], "rows": v["indices"], "source": v["indexSource"], "cutoff": v["cutoff"]}, nil
			}
			key := "market"
			if route == "sentiment" {
				key = "emotion"
			}
			r := maps.Clone(v[key].(obj))
			for _, k := range []string{"observation", "live", "replay", "cutoff", "phase", "stage", "feed", "closeStatus", "sampleOnly", "at", "start", "end", "requested"} {
				r[k] = v[k]
			}
			return r, nil
		}
	}
	if route == "observe" {
		return observe(dates, day, p)
	}
	if route == "pulse" || route == "cycle" || route == "trend" {
		detail := p.Get("panels") == "1"
		p.Del("panels")
		if route == "pulse" && detail {
			selection, err := pulseSelection(dates, day, p)
			if err != nil {
				return nil, err
			}
			return panelPulse(selection, dates, p.Get("side")), nil
		}
		v, e := observeAt(dates, day, p, route == "trend")
		if e != nil {
			return nil, e
		}
		if p.Get("group") != "" {
			return nil, fmt.Errorf("分组请使用 observe")
		}
		i := 0
		if p.Has("idx") {
			i, e = strconv.Atoi(p.Get("idx"))
		}
		if e != nil || i < 0 || i >= len(v["indices"].([]obj)) {
			return nil, fmt.Errorf("指数序号无效")
		}
		if route == "cycle" {
			c, err := cycle(v, dates, i)
			if err == nil && detail {
				return panelCycle(c), nil
			}
			return c, err
		}
		if route == "trend" {
			return panelTrend(v)
		}
		q, err := pulse(v, i, p.Get("quick") == "1")
		if err == nil && q["observation"] == nil {
			q["observation"] = v["observation"]
		}
		return q, err
	}
	if day == "" {
		day = dates[0]
	}
	i := slices.Index(dates, day)
	if i < 0 {
		return nil, fmt.Errorf("日期 %s 不在可选的交易日内", day)
	}
	switch route {
	case "flow":
		return flow(day, p.Get("direction"))
	case "papers":
		return papers(day, code, p.Get("kind"))
	case "watch":
		codes, e := watchlist("")
		if e != nil {
			return nil, e
		}
		selection := url.Values{"view": {"stocks"}}
		if stamp := p.Get("asof"); stamp != "" {
			selection.Set("asof", stamp)
		}
		point, e := selectDeskObservation(dates, day, selection)
		if e != nil {
			return nil, e
		}
		t, e := point.section()
		if e != nil {
			return nil, e
		}
		rows := []obj{}
		for _, c := range codes {
			row := t.row(c)
			q := t.display(row)
			r := t.deskRow(row, false)
			if q.Close > 0 {
				maps.Copy(r, q.view())
			}
			rows = append(rows, r)
		}
		return obj{"date": day, "codes": codes, "rows": rows, "quoteVersion": point.version(), "sampleOnly": point.stats["sampleOnly"] == true}, nil
	case "market", "sectors":
		if g := p.Get("group"); route == "sectors" && g != "" && g != "theme" && g != "basic" {
			return boardList(day, g)
		}
		d, e := dayFor(day)
		if e != nil {
			return nil, e
		}
		if route == "market" {
			s := maps.Clone(d.Summary)
			s["observation"] = (&frame{date: day, received: d.received}).observation(false, d.Summary)
			s["closeStatus"], _ = closing(day)
			return s, nil
		}
		if p.Get("group") == "theme" {
			if d.Pools.Rows["zt"] == nil || d.Pools.ReasonError != "" {
				return nil, fmt.Errorf("该日未取得涨停题材")
			}
			return memo("themes"+day, 15*time.Minute, func() (obj, error) {
				return obj{"date": day, "rows": sectors(d.Rows, true), "source": "同花顺涨停原因 · 同一股票可归入多项"}, nil
			})
		}
		return obj{"date": day, "rows": d.Sectors, "catalog": d.Catalog, "source": "Tushare stock_basic 行业 · 当日有成交样本"}, nil
	case "indices":
		return obj{"date": day, "rows": marketIndices(day), "source": "Tushare index_daily"}, nil
	case "sentiment":
		s := maps.Clone(sentimentSummary(day))
		s["closeStatus"], _ = closing(day)
		if len(s["missing"].([]string)) == 4 {
			return nil, fmt.Errorf("%s 四池未覆盖", day)
		}
		return s, nil
	case "lhb":
		return lhb(day, code)
	case "screen":
		if tableView {
			return screenTable(dates, day, p)
		}
		p.Del("preset")
		p.Del("date")
		if p.Get("q") != "" || len(p.Encode()) > 250 || len(p.Get("limit")) >= 4 {
			return screen(day, p)
		}
		return memo("screen"+day+p.Encode(), 2*time.Minute, func() (obj, error) { return screen(day, p) })
	case "stock":
		return stock(dates, day, code, p)
	case "minute":
		// The CLI, HTTP and drawer use the same one-symbol window. An exact
		// minute does not have to coincide with a market replay slot.
		p.Set("view", "minute")
		return workQuery(dates, day, p)
	case "history":
		return memo("history"+day+p.Encode(), 2*time.Minute, func() (obj, error) {
			return history(dates[i:min(len(dates), i+limitDays(p.Get("days")))], code, p.Get("sector"))
		})
	case "track":
		anchor := strings.ReplaceAll(p.Get("anchor"), "-", "")
		if !slices.Contains(dates, anchor) {
			return nil, fmt.Errorf("请指定有效起始日 anchor")
		}
		return memo("track"+day+p.Encode(), 2*time.Minute, func() (obj, error) { return track(day, anchor, p.Get("pool"), p.Get("sector")) })
	}
	return nil, fmt.Errorf("未知查询，请查看 /api/stats")
}
func api(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	path := strings.TrimPrefix(r.URL.Path, "/api/")
	p := r.URL.Query()
	if path != "stats" {
		if path == "desk" {
			view := p.Get("view")
			if !slices.Contains([]string{"stocks", "search", "chartSearch", "members", "boards", "minute", "kline", "flow", "sparks"}, view) {
				view = "unknown"
			}
			webReads.add("desk." + view)
		} else {
			if len(path) < 40 {
				webReads.add(path)
			}
		}
	}
	var v any
	var e error
	if path == "archive" && r.Method == http.MethodPost {
		v, e = saveResearch(w, r)
	} else {
		v, e = query(path, p)
	}
	if e != nil {
		w.WriteHeader(422)
		body := obj{"error": e.Error()}
		if errors.Is(e, errNoReplay) {
			body["retryable"] = false
		}
		v = body
	}
	b := toJSON(v)
	if e == nil && len(b) > 32768 && slices.ContainsFunc(strings.Split(r.Header.Get("Accept-Encoding"), ","), func(enc string) bool { return strings.TrimSpace(enc) == "gzip" }) {
		w.Header().Set("Content-Encoding", "gzip")
		w.Header().Add("Vary", "Accept-Encoding")
		z, _ := gzip.NewWriterLevel(w, gzip.BestSpeed)
		_, _ = z.Write(b)
		_ = z.Close()
		return
	}
	w.Write(b)
}
func serve(dataName string) error {
	exe, e := os.Executable()
	if e != nil {
		return e
	}
	dir = filepath.Join(filepath.Dir(exe), dataName)
	if e = os.MkdirAll(dir, 0700); e != nil {
		return e
	}
	www, _ := fs.Sub(assets, "frontend-react/dist")
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/", api)
	mux.HandleFunc("GET /api/versions", versions)
	mux.HandleFunc("POST /api/archive", api)
	mux.HandleFunc("POST /api/watch", toggleWatch)
	mux.HandleFunc("POST /api/indicator", customAPI)
	mux.Handle("GET /", http.FileServerFS(www))
	s := &http.Server{ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != addr && r.Host != "localhost:"+port || r.Header.Get("Sec-Fetch-Site") == "cross-site" && strings.HasPrefix(r.URL.Path, "/api/") {
			http.Error(w, "local only", 403)
			return
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			w.Header().Set("Cache-Control", "public,max-age=31536000,immutable")
		}
		mux.ServeHTTP(w, r)
	})}
	ln, e := net.Listen("tcp4", addr)
	if e != nil {
		return e
	}
	log.Printf("观澜 http://%s  PID %d", addr, os.Getpid())

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	stream.archive = &tapeLog{}
	go stream.run(ctx)
	go stream.runMaintenance(ctx)
	go runBoards(ctx)
	return s.Serve(ln)
}
func main() {
	// A check process has its own CLI target, data and loopback-only input.
	// No HTTP handler or environment variable can enable this on a running service.
	if len(os.Args) > 1 && os.Args[1] == "check" {
		if err := checkCommand(os.Args[2:]); err != nil {
			log.Fatal(err)
		}
		return
	}
	if len(os.Args) == 3 && os.Args[1] == "serve" && (os.Args[2] == "-h" || os.Args[2] == "--help") {
		fmt.Print(cli.Help(addr, true, "serve"))
		return
	}
	if len(os.Args) < 2 || os.Args[1] == "serve" {
		if len(os.Args) > 3 {
			fmt.Fprintln(os.Stderr, "用法  guanlan-web serve [配置文件路径]")
			os.Exit(2)
		}
		var cfg string
		if len(os.Args) == 3 {
			cfg = os.Args[2]
		}
		if e := configure(cfg); e != nil {
			log.Fatal(e)
		}
		if e := serve("data"); e != nil {
			log.Fatal(e)
		}
		return
	}
	command(os.Args[1:])
}

func command(args []string) {
	if args[0] == "history-data" {
		if len(args) == 1 || args[1] == "-h" || args[1] == "--help" {
			fmt.Print(cli.Help(addr, true, "history-data"))
			return
		}
		if err := historyCLI(args[1:]); err != nil {
			log.Fatal(err)
		}
		return
	}
	os.Exit(cli.Run(args, addr, true, os.Stdout, os.Stderr))
}
