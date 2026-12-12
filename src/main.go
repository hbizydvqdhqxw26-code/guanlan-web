package main

import (
	"embed"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"time"
)

const addr = "127.0.0.1:17866"
const help = `观澜 Web • 本机行情研究
  guanlan-web                       启动 http://127.0.0.1:17866
  guanlan-web <查询> [字段=值] ...   直接输出同一服务的 JSON
  GET /api/<查询>?date=YYYYMMDD     省略日期取最近盘后日，显式日期严格校验
  calendar | market | indices | sectors | sentiment | watch | stats
  sectors group=industry|concept|region|primary|detail  对应日板块及排序，screen board=BK1033.DC 查成分
  sectors group=theme  涨停原因分组，screen tag=人形机器人 精确匹配
  live 只看最新报价，不能指定日期
  flow [direction=out] 盘后资金流
  papers code=300750.SZ kind=notice|report
  screen q=宁德 sector=电气设备 pool=zt nost=1 minpct=2 minamount=5 sort=amount order=desc limit=100 offset=0
  stock code=300750.SZ period=D|W|M adj=raw|qfq|hfq
  minute code=300750.SZ | book code=300750.SZ (仅最新)
  history days=10 [code=...] [sector=...] | track anchor=YYYYMMDD pool=zt
  lhb [code=...]  不带证券返回榜单，带证券返回当日席位
  screen 组合 min/max + pct,amount,turn,level,close,amplitude,cap,ratio,pe,ret5,vol5  study=1 返回五日指标
  金额、市值筛选单位为亿，返回值为元。涨跌幅为百分数，成交量为手。
`

//go:embed web/*
var assets embed.FS
var validCode = regexp.MustCompile(`^[0-9]{6}\.(SH|SZ|BJ)$`)

func query(route string, p url.Values) (any, error) {
	if route == "stats" {
		var m runtime.MemStats
		runtime.ReadMemStats(&m)
		return obj{"pid": os.Getpid(), "heapMiB": round(float64(m.HeapAlloc)/1048576, 2), "external": netCalls.Load(), "diskHits": reads.Load(), "memoryHits": hits.Load(), "joined": joins.Load(), "computations": builds.Load(), "help": help}, nil
	}
	code := full(strings.ToUpper(p.Get("code")))
	if code != "" && !validCode.MatchString(code) {
		return nil, fmt.Errorf("证券代码须为 6 位或 Tushare 格式")
	}
	if (route == "stock" || route == "minute" || route == "papers" || route == "book") && code == "" {
		return nil, fmt.Errorf("请指定证券 code")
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
		return obj{"date": dates[0], "days": dates}, nil
	}
	day := strings.ReplaceAll(p.Get("date"), "-", "")
	if day == "" {
		day = dates[0]
	}
	i := slices.Index(dates, day)
	if i < 0 {
		return nil, fmt.Errorf("日期 %s 不在可选的盘后交易日内", day)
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
		d, e := dayFor(day)
		if e != nil {
			return nil, e
		}
		rows := []obj{}
		for _, c := range codes {
			if i, ok := d.ByCode[c]; ok {
				rows = append(rows, d.Rows[i].view())
			} else {
				rows = append(rows, obj{"code": c, "name": "当日无成交"})
			}
		}
		return obj{"date": day, "codes": codes, "rows": rows}, nil
	case "market", "sectors":
		if g := p.Get("group"); route == "sectors" && g != "" && g != "theme" && g != "basic" {
			return boardList(day, g)
		}
		d, e := dayFor(day)
		if e != nil {
			return nil, e
		}
		if route == "market" {
			return d.Summary, nil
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
		s := sentimentSummary(day)
		if len(s["missing"].([]string)) == 4 {
			return nil, fmt.Errorf("%s 四池未覆盖", day)
		}
		return s, nil
	case "lhb":
		return lhb(day, code)
	case "screen":
		p.Del("preset")
		p.Del("date")
		if p.Get("q") != "" || len(p.Encode()) > 250 || len(p.Get("limit")) >= 4 {
			return screen(day, p)
		}
		return memo("screen"+day+p.Encode(), 2*time.Minute, func() (obj, error) { return screen(day, p) })
	case "stock":
		return stock(day, code, p.Get("period"), p.Get("adj"))
	case "minute":
		return intraday(day, code)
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
	v, e := query(path, p)
	if e != nil {
		w.WriteHeader(422)
		v = obj{"error": e.Error()}
	}
	w.Write(toJSON(v))
}
func serve() error {
	exe, e := os.Executable()
	if e != nil {
		return e
	}
	dir = filepath.Join(filepath.Dir(exe), "data")
	if e = os.MkdirAll(dir, 0700); e != nil {
		return e
	}
	www, _ := fs.Sub(assets, "web")
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/", api)
	mux.HandleFunc("POST /api/watch", toggleWatch)
	mux.Handle("GET /", http.FileServerFS(www))
	s := &http.Server{ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 60 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != addr && r.Host != "localhost:17866" || r.Header.Get("Sec-Fetch-Site") == "cross-site" && strings.HasPrefix(r.URL.Path, "/api/") {
			http.Error(w, "local only", 403)
			return
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		if r.URL.Path == "/echarts.min.js" {
			w.Header().Set("Cache-Control", "public,max-age=86400")
		}
		mux.ServeHTTP(w, r)
	})}
	ln, e := net.Listen("tcp4", addr)
	if e != nil {
		return e
	}
	log.Printf("观澜 http://%s  PID %d", addr, os.Getpid())
	go func() {
		var done string
		for {
			days, e := calendar()
			if e == nil && days[0] != done {
				if _, err := dayFor(days[0]); err == nil {
					done = days[0]
				} else {
					log.Print(err)
				}
			}
			time.Sleep(5 * time.Minute)
		}
	}()
	return s.Serve(ln)
}
func main() {
	if len(os.Args) < 2 || os.Args[1] == "serve" {
		var cfg string
		if len(os.Args) == 3 {
			cfg = os.Args[2]
		}
		if e := configure(cfg); e != nil {
			log.Fatal(e)
		}
		if e := serve(); e != nil {
			log.Fatal(e)
		}
		return
	}
	route := os.Args[1]
	if route == "help" || route == "--help" {
		fmt.Print(help)
		return
	}
	p := url.Values{}
	for _, v := range os.Args[2:] {
		k, s, ok := strings.Cut(v, "=")
		if !ok {
			log.Fatal("参数形式为 字段=值")
		}
		p.Set(k, s)
	}
	c := http.Client{Timeout: 120 * time.Second, Transport: &http.Transport{}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	r, e := c.Get("http://" + addr + "/api/" + url.PathEscape(route) + "?" + p.Encode())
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
