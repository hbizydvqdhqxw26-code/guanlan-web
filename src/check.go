package main

import (
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// check PORT serve INPUT_PORT "YYYY-MM-DD HH:MM:SS" runs the release's
// normal workers against a local recording server. Only the exchange clock
// has an offset. Timers, cache age, HTTP, disk and SSE use elapsed real time.
// check PORT ROUTE ... uses the ordinary CLI on that same isolated instance.
func checkCommand(args []string) error {
	if len(args) < 2 || !checkPort(args[0]) {
		return fmt.Errorf("验收用法 check 独立端口 serve 本地回包端口 \"上海起始时间\"，或 check 独立端口 查询")
	}
	if args[1] == "history-data" {
		return fmt.Errorf("验收入口不操作正式历史目录")
	}
	root := "check-data-" + args[0]
	if args[1] == "serve" {
		if len(args) != 4 || !checkPort(args[2]) || args[2] == args[0] {
			return fmt.Errorf("需提供独立的本地回包端口和上海起始时间")
		}
		start, err := time.ParseInLocation(time.DateTime, args[3], sh)
		if err != nil {
			return err
		}
		exe, err := os.Executable()
		if err != nil {
			return err
		}
		path := filepath.Join(filepath.Dir(exe), root)
		if target, err := filepath.EvalSymlinks(path); err == nil && !strings.EqualFold(target, path) || err != nil && !os.IsNotExist(err) {
			return fmt.Errorf("验收目录不可用 %s", path)
		}
		apiKey = "offline-check"
		client.Transport = &localInput{addr: "127.0.0.1:" + args[2]}
		wall := time.Now()
		now = func() time.Time { return start.Add(time.Since(wall)) }
		log.Printf("隔离验收 · 本机回包 · 上海起始时间 %s · %s", args[3], path)
	}
	port, addr = args[0], "127.0.0.1:"+args[0]
	help = "隔离验收 · 仅本机回包\n" + strings.Replace(help, "http://127.0.0.1:17866", "http://"+addr, 1)
	if args[1] == "serve" {
		return serve(root)
	}
	command(args[1:])
	return nil
}

func checkPort(v string) bool {
	n, e := strconv.Atoi(v)
	return e == nil && n >= 20000 && n <= 65535 && strconv.Itoa(n) == v
}

// Never use the system proxy, production credentials or an upstream fallback.
// The existing client also rejects redirects.
type localInput struct {
	addr      string
	transport http.Transport
}

func (l *localInput) RoundTrip(req *http.Request) (*http.Response, error) {
	r := req.Clone(req.Context())
	r.URL.Scheme, r.URL.Host, r.URL.User = "http", l.addr, nil
	r.Host = l.addr
	r.Header.Set("X-Recorded-Host", req.URL.Hostname())
	return l.transport.RoundTrip(r)
}
