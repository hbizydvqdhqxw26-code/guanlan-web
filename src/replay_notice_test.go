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
	for _, k := range []string{"10:30", "10:45", "11:00"} {
		f, e := replayFrame(day, "20261210", k)
		if e != nil {
			t.Fatal(e)
		}
		x := *f
		x.index = replayIndices(day, "20261210", k)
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
	publish("10:30")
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
		replay := p.Has("until")
		if !replay && (route == "desk" || route == "chart" || route == "observe" || route == "pulse" || route == "trend" || route == "cycle") {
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
		case "chart":
			if !replay {
				// Match the controlled capture to the historical bar cutoff.
				x := v.(obj)
				x["at"] = frames[str(x["cutoff"])].at
			}
		case "calendar":
			x := v.(obj)
			x["preferLive"] = true
			x["date"] = day
			x["phase"] = "回放"
			x["cutoff"] = until
		case "observe":
			if replay {
				break
			}
			x := v.(obj)
			x["live"] = true
			x["replay"] = false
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
 let reads=0,research=[]
 p.on('response',r=>{if(!r.ok())errors.push([r.status(),r.url()])})
 p.on('pageerror',e=>errors.push(e.message))
 p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
 p.on('request',r=>{if(r.url().includes('/api/observe?'))reads++;if(/\/api\/(cycle|pulse|trend)\?/.test(r.url()))research.push(r.url())})
 const push=async k=>p.request.get(base+'/advance?k='+k)
 await p.goto(base)
 const board=p.locator('[data-panel="板块排行"]').first()
 await board.getByText(/10:30:00 成分聚合/).waitFor({timeout:80000})
 await p.waitForTimeout(500)
 const normal=reads
 await push('10:30')
 await p.waitForTimeout(600);assert.equal(reads,normal)
 await push('error')
 await p.getByText(/测试窗口暂停/).first().waitFor()
 assert.equal(reads,normal)
 const toolbar=p.locator('header').first()
 await toolbar.getByRole('button',{name:'回放',exact:true}).click()
 await p.getByRole('slider',{name:'观察时点'}).waitFor()
 await p.locator('[role=status]').filter({hasText:'10:30 · 回放'}).waitFor()
 await board.getByText(/10:30:00 成分聚合/).waitFor()
 assert.equal(await p.locator('[data-quote-version]').count(),0)
 const frozen=reads
 await push('10:45')
 await p.waitForTimeout(500)
 assert.equal(reads,frozen)
 await toolbar.getByRole('button',{name:'关闭回放'}).click()
 await p.locator('[data-quote-version]').waitFor()
 await p.getByText(/测试窗口暂停/).first().waitFor({state:'hidden'})
 await board.getByText(/10:45:00 成分聚合/).waitFor({timeout:10000})
 await toolbar.getByText('个股行情',{exact:true}).click()
 await p.locator('[data-panel="分时"]').first().waitFor()
 await board.getByText(/10:45:00 成分聚合/).waitFor()
 assert.deepEqual([...new Set(research.map(r=>new URL(r).pathname))].sort(),['/api/cycle','/api/pulse','/api/trend'])
 research=[]
 await push('11:00')
 await board.getByText(/11:00:00 成分聚合/).waitFor()
 await p.waitForTimeout(600)
 assert.equal(reads,frozen+2)
 assert.deepEqual(research,[])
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
