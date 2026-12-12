package main

import (
	"crypto/sha256"
	"fmt"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// Test-only clock. Prices, cohorts, historical queries, JS and the SSE
// publisher are real. The phase, failure and publication times are controlled.
// No production replay flag, endpoint or test data is included in the binary.
func TestReplaySSE(t *testing.T) {
	if os.Getenv("REPLAY_CHROME") == "" {
		t.Skip("opt-in controlled Chrome replay")
	}
	if e := configure(os.Getenv("OBSERVE_CONFIG")); e != nil {
		t.Fatal(e)
	}
	dir = "../output/data"
	defer func() { dir = "" }()
	const day = "20261211"
	frames := map[string]*frame{}
	for _, k := range []string{"10:45", "11:00"} {
		f, e := replayFrame(day, "20261210", k)
		if e != nil {
			t.Fatal(e)
		}
		x := *f
		x.digest = sha256.Sum256([]byte(k))
		frames[k] = &x
	}
	var selected atomic.Value
	publish := func(key string) {
		meta := obj{"date": day, "phase": "回放", "preferLive": true}
		if key == "error" {
			stream.finish(nil, fmt.Errorf("测试窗口暂停"), meta, time.Second)
			return
		}
		selected.Store(key)
		stream.finish(frames[key], nil, meta, time.Second)
	}
	publish("10:45")
	mux := http.NewServeMux()
	www, _ := fs.Sub(assets, "frontend-react/dist")
	mux.Handle("/", http.FileServerFS(www))
	mux.HandleFunc("/api/versions", versions)
	mux.HandleFunc("/advance", func(w http.ResponseWriter, r *http.Request) {
		k := r.URL.Query().Get("k")
		if frames[k] == nil && k != "error" {
			w.WriteHeader(400)
			return
		}
		publish(k)
		w.WriteHeader(204)
	})
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		route := strings.TrimPrefix(r.URL.Path, "/api/")
		p := r.URL.Query()
		until := selected.Load().(string)
		if stamp := p.Get("asof"); len(stamp) == 19 {
			until = stamp[11:16]
		}
		if route == "desk" || route == "observe" || route == "pulse" || route == "trend" || route == "cycle" {
			p.Del("asof")
			p.Set("until", until)
			p.Set("date", day)
		}
		v, e := query(route, p)
		w.Header().Set("Content-Type", "application/json")
		if e != nil {
			w.WriteHeader(422)
			w.Write(toJSON(obj{"error": e.Error()}))
			return
		}
		switch route {
		case "calendar":
			x := v.(obj)
			x["preferLive"] = true
			x["date"] = day
			x["phase"] = "回放"
		case "observe":
			x := v.(obj)
			x["live"] = true
			x["current"] = true
			x["start"] = until + ":00"
			x["end"] = until + ":00"
		}
		w.Write(toJSON(v))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()
	cmd := exec.Command("node", "-e", `const {chromium}=require(process.env.PW),assert=require("node:assert/strict")
 ;(async()=>{
 const b=await chromium.launch({channel:"chrome",headless:true})
 try{
 const base=process.argv[1],p=await b.newPage({viewport:{width:1650,height:1120}}),errors=[]
 let reads=0
 p.on('response',r=>{if(!r.ok())errors.push([r.status(),r.url()])})
 p.on('pageerror',e=>errors.push(e.message))
 p.on('request',r=>{if(r.url().includes('/api/observe?'))reads++})
 const push=async k=>p.request.get(base+'/advance?k='+k)
 await p.goto(base)
 const board=p.locator('[data-panel="板块排行"]').first()
 await board.getByText(/10:45:00 成分聚合/).waitFor({timeout:80000})
 await p.waitForTimeout(500)
 const normal=reads
 await push('10:45')
 await p.waitForTimeout(600);assert.equal(reads,normal)
 await push('error')
 await p.getByText(/测试窗口暂停/).first().waitFor()
 assert.equal(reads,normal)
 await push('11:00')
 await board.getByText(/11:00:00 成分聚合/).waitFor()
 await p.getByText(/测试窗口暂停/).first().waitFor({state:'hidden'})
 await p.waitForTimeout(800)
 assert.equal(reads,normal+1)
 await board.getByText('排行',{exact:true}).click()
 const item=board.locator('tr[data-row-code="BK1033"]')
 assert.match(await item.getAttribute('title'),/名次变化 \+8/)
 assert.deepEqual(errors,[])
 console.log(JSON.stringify({mode:'historical-clock',normal,after:reads,errors,version:await p.locator('[data-quote-version]').getAttribute('data-quote-version')}))
 }finally{await b.close()}
 })().catch(e=>{console.error(e);process.exitCode=1})`, srv.URL)
	b, e := cmd.CombinedOutput()
	t.Log(string(b))
	if e != nil {
		t.Fatal(e)
	}
}
