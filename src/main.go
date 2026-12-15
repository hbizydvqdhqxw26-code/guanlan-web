package main

import (
	"compress/gzip"
	"context"
	"embed"
	"errors"
	"fmt"
	"io"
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
var help = `观澜 Web • 本机行情研究
  guanlan-web                       启动 http://` + addr + `
  guanlan-web <查询> [字段=值] ...   直接输出同一服务的 JSON
  GET /api/<查询>?date=YYYYMMDD     省略日期按沪市日历与上海时钟取开盘后的最近交易日，显式日期严格校验
  feed [code=300750.SZ] 实时状态、版本与快照变化
  calendar | market | indices | sectors | sentiment | watch | stats
  sectors group=industry|concept|region|primary|detail  对应日板块及排序，screen board=BK1033.DC 查成分
  sectors group=theme  涨停原因分组，screen tag=人形机器人 精确匹配
  live 只看最新报价，不能指定日期
  archive date=YYYYMMDD [id=研究截面编号 | asof=原始发布版本] 本地读取实际观察、已保存截面或近期帧，不访问行情源
  archive save=1 date=YYYYMMDD [asof=版本 | until=11:00] [codes=...] fields=code,name,price,change_pct 使用证券表参数显式保存，默认最多6000行
  observe [date=YYYYMMDD | mode=live] [group=up|down|flat|above|all|bin.gt7] 快照名单须带 asof=返回的at
  desk view=stocks|boards|members|flow|minute|sparks|kline [date=YYYYMMDD] [until=11:00] [board=BK1033.DC] [code=300750.SZ]
  trend 同时获取指数分时和沪深成交进度
  observe date=YYYYMMDD until=11:00 group=atUp|atDown|offHigh|touched|priorMatched 过程名单
  cycle | pulse [date=YYYYMMDD | mode=live] [idx=0..4] 十日对照及分钟重算；与 observe 均可指定 until=11:00 回放
  flow [direction=out] 盘后资金流
  papers code=300750.SZ kind=notice|report
  screen q=宁德 sector=电气设备 pool=zt nost=1 minpct=2 minamount=5 sort=amount order=desc limit=100 offset=0
  chart code=300750.SZ period=D|W|M|1|5|15|30|60 adj=qfq|hfq|raw count=420 [date=YYYYMMDD] [until=11:00] [studies=JSON] [custom=id,id] | indicators
  watch members=板块ID [date=交易日 until=时点]  查看服务端成员，历史重建不写入实际观察
  watch changes=板块ID [code=证券代码 cursor=游标] | watch definition=条件版本
  screen view=table decisions=1  附逐股 hit、miss、unknown 与窗口证据。公式 completed=true 仅用已完成日柱窗口
  screen view=functions  可用函数、字段与自定义指标示例
  screen view=validate formulas=JSON  校验单个公式，输出字段依赖与日 K 窗口
  screen view=conditions  证券表的条件类型、预设与口径
  screen view=table [date=20261211] [until=11:00|asof=版本] [codes=300750.SZ,000001.SZ] [board=BK1033.DC] [venue=创业板]
    fields=code,name,price,change_pct,amount,float_mv,turnover sort=amount order=desc offset=0 limit=100
    q=名称或代码 exchange=SZ is_st=false suspended=false minamount=100000000 maxfloat_mv=15000000000 minturnover=3
    whole=1 一次返回完整命中名单，where=JSON 的逐条判定见每行 _proof。单股预览指定 codes 及公式列。
  chart 的前复权日 K 可附 signal=单个公式数组JSON [predicate=该公式条件JSON]，命中标记见 custom 的 @screen。
  表模式按上市身份取范围，金额和市值阈值为元，成交量为手，百分比为百分数。未知条件单列计数。
  stock code=300750.SZ period=D|W|M adj=raw|qfq|hfq
  minute code=300750.SZ | book code=300750.SZ (仅最新)
  history-data status | prepare input=来源清单.json | revise input=修订清单.json | read code=... from=... date=... | update date=... | fill from=... date=... [codes=...] [fields=daily,adj_factor,suspend_d] [config=...]
  history days=10 [code=...] [sector=...] | track anchor=YYYYMMDD pool=zt
  lhb [code=...]  不带证券返回榜单，带证券返回当日席位
  screen 组合 min/max + pct,amount,turn,level,close,amplitude,cap,ratio,pe,ret5,vol5  study=1 返回五日指标
  原 screen 金额、市值筛选单位为亿，返回值为元。涨跌幅为百分数，成交量为手。
`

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
		return obj{"feed": stream.stats(), "httpReads": webReads.snapshot(), "datasets": datasetReads.snapshot(), "tushare": apiAttempts.snapshot(), "tushareTiming": providerTimes(), "rawCache": rawHits.snapshot(), "pid": os.Getpid(), "heapMiB": round(float64(m.HeapAlloc)/1048576, 2), "external": netCalls.Load(), "diskHits": reads.Load(), "memoryHits": hits.Load(), "joined": joins.Load(), "computations": builds.Load(), "help": help}, nil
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
	if len(os.Args) < 2 || os.Args[1] == "serve" {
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
	route := args[0]
	if route == "history-data" {
		if e := historyCLI(args[1:]); e != nil {
			log.Fatal(e)
		}
		return
	}
	if route == "help" || route == "--help" {
		fmt.Print(help)
		return
	}
	p := url.Values{}
	for _, v := range args[1:] {
		k, s, ok := strings.Cut(v, "=")
		if !ok {
			log.Fatal("参数形式为 字段=值")
		}
		p.Set(k, s)
	}
	c := http.Client{Timeout: 120 * time.Second, Transport: &http.Transport{}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	// A cold, full-prefix indicator scan can span thousands of market dates.
	if route == "screen" && p.Get("view") == "table" && p.Has("formulas") {
		c.Timeout = time.Hour
	}
	req, e := http.NewRequest(http.MethodGet, "http://"+addr+"/api/"+url.PathEscape(route)+"?"+p.Encode(), nil)
	if e != nil {
		log.Fatal(e)
	}
	if route == "archive" && p.Get("save") == "1" {
		req.Method = http.MethodPost
		req.Header.Set("X-Guanlan", "archive")
		req.Header.Set("Origin", "http://"+addr)
		c.Timeout = time.Hour
	}
	r, e := c.Do(req)
	if e != nil {
		log.Fatal("请先启动观澜。", e)
	}
	defer r.Body.Close()
	io.Copy(os.Stdout, r.Body)
	fmt.Println()
	if r.StatusCode != 200 {
		os.Exit(1)
	}
}
