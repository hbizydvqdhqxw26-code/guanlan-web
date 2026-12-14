const { chromium } = require(process.env.PW || 'playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const mode = process.argv[3], base = process.argv[2], root = '../output/chart-operations/'
fs.mkdirSync(root, { recursive: true })

;(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const p = await browser.newPage({ viewport: { width: 1640, height: 1060 }, locale: 'zh-CN' })
  p.setDefaultTimeout(9000)
  const pause = ms => p.waitForTimeout(ms)
  const shot = async name => {
    await pause(160)
    await p.screenshot({ path: root + name + '.png' })
  }
  const log = { chrome: browser.version(), errors: [], injected: [], history: [], changes: [] }
  const day = p.locator('[data-panel="日 K"]').first()
  const minute = p.locator('[data-panel="分时"]').first()
  const pro = p.locator('[data-superchart]')
  const canvas = panel => panel.locator('[data-wb-kline-canvas]').first()
  const state = c => c.evaluate(el => ({
    count: +el.dataset.wbLoadedBars, from: el.dataset.wbVisibleStart, to: el.dataset.wbVisibleEnd,
    scope: el.dataset.wbScope, status: el.dataset.wbHistory, drawn: el.querySelectorAll('canvas').length,
  }))
  const wait = async (c, check) => {
    for (let i = 0; i < 90; i++) {
      const v = await state(c)
      if (v.drawn && v.from && check(v)) return v
      await pause(80)
    }
    throw Error('Unexpected chart ' + JSON.stringify(await state(c)))
  }
  const select = async code => {
    await p.getByLabel('搜索股票').fill(code)
    await p.getByRole('button', { name: new RegExp(code + '\\.SZ') }).first().click()
  }
  const drag = async c => {
    const box = await c.boundingBox()
    const x = box.x + box.width * .12, y = box.y + box.height * .46
    await p.mouse.move(x, y)
    await p.mouse.down()
    await p.mouse.move(x + box.width * .73, y, { steps: 8 })
    await p.mouse.up()
    await pause(50)
  }
  const data = new Map()
  let failure, held, observe, injectedHttp = 0
  const received = []
  p.on('pageerror', e => log.errors.push(e.stack))
  p.on('console', m => {
    if (m.type() !== 'error') return
    if (m.text().includes('422') && injectedHttp > 0) { injectedHttp--; return }
    log.errors.push(m.text())
  })
  await p.route('**/api/observe?*', async r => {
    if (!observe) await new Promise(resolve => { observe = resolve })
    injectedHttp++
    log.injected.push('observe 422')
    await r.fulfill({ status: 422, json: { error: '测试统计失败' } })
  })
  await p.route('**/api/chart?*', async r => {
    const u = new URL(r.request().url()).searchParams
    const n = +u.get('count'), id = u.get('adj')
    if (n > 420) {
      await new Promise(resolve => { held = resolve })
      held = null
      if (failure === id) {
        failure = null
        log.injected.push('history 422 ' + id)
        injectedHttp++
        return r.fulfill({ status: 422, json: { error: '测试历史失败' } })
      }
    }
    const started = Date.now()
    const res = await r.fetch()
    if (!res.ok()) { log.errors.push(await res.text()); return r.fulfill({response:res}) }
    const json = await res.json()
    received.push({n, id, code:json.code, at:u.get('asof'), cutoff:json.cutoff, adj:json.adjust,
      basis:json.factorDate, price:json.bars.at(-1).close, pct:json.bars.at(-1).pct, ma:json.series.ma?.s1.at(-1)})
    const key = [id, json.code, json.date, json.cutoff, json.klt].join('|')
    const prev = data.get(key)
    if (n > 420 && prev) {
      assert.deepEqual(json.bars.slice(-prev.bars.length), prev.bars)
      assert.deepEqual(json.rows.slice(-prev.rows.length), prev.rows)
      for (const [name, group] of Object.entries(prev.series))
        for (const [k, vs] of Object.entries(group))
          assert.deepEqual(json.series[name][k].slice(-vs.length), vs)
      log.history.push({ key, n, prefix: json.prefix, overlap: prev.bars.length, msThroughComparison: Date.now()-started })
    }
    data.set(key, json)
    await r.fulfill({ response: res })
  })
  const exercise = async (panel, id) => {
    const c = canvas(panel)
    await c.scrollIntoViewIfNeeded()
    await wait(c, v => v.count === 420)
    failure = id
    for (const count of [1020, 1620, 2065]) {
      for (let i = 0; i < 32 && !held; i++) {
        await drag(c)
        if (i % 5 === 4) await pause(210)
      }
      const before = await wait(c, v => v.status === 'loading' && !!held)
      await pause(190)
      const atEdge = await state(c)
      console.log(id, count, 'waiting', atEdge)
      assert.equal(atEdge.count, before.count)
      assert.ok(atEdge.drawn)
      held()
      if (count === 1020) {
        await wait(c, v => v.status === 'retry')
        const failed = await state(c)
        assert.deepEqual([failed.from,failed.to,failed.count],[atEdge.from,atEdge.to,atEdge.count])
        await shot(id + '-retry')
        await panel.getByText('更早历史拉取失败，点击重试').first().click()
        await wait(c, v => v.status === 'loading' && !!held)
        held()
      }
      await wait(c, v => v.count === count)
      await pause(320)
      const after = await state(c)
      console.log(id, count, 'after', after)
      assert.deepEqual([after.from,after.to], [atEdge.from,atEdge.to])
      log.changes.push({ before: atEdge, after })
    }
    assert.equal((await state(c)).status, 'done')
    for (let i = 0; i < 14; i++) await drag(c)
    await pause(350)
    assert.equal(held,null)
    assert.equal((await state(c)).from,'2018-06-11')
    await shot(id + '-boundary')
  }

  try {
    if (mode === 'versions') {
      await p.goto(base + '/?date=20261211')
      await p.locator('header').first().getByText('个股行情', {exact:true}).click()
      await select('300750')
      const daily = canvas(day)
      await wait(daily, v => v.count===420)
      await daily.scrollIntoViewIfNeeded()
      await drag(daily)
      const dayHistory = await state(daily)
      assert.notEqual(dayHistory.to, '2026-12-11')
      await day.getByText(/超级图表/).first().click()
      await pro.locator('[title="切换分钟 K 线"]').click()
      await p.getByText('5分钟', {exact:true}).last().click()
      const c = canvas(pro)
      const tail = await wait(c, v => v.to === '2026-12-11 10:30')
      await p.request.get(base+'/advance?k=10:45')
      const moved = await wait(c,v=>v.to === '2026-12-11 10:45')
      assert.equal(moved.count, tail.count)
      assert.notEqual(tail.from, moved.from)
      await drag(c)
      await pause(300)
      const past = await state(c)
      assert.notEqual(past.to,moved.to)
      await p.request.get(base+'/advance?k=11:00')
      await pro.locator('[data-chart-through="2026-12-11 11:00:00"]').waitFor()
      await pause(500)
      const after = await state(c)
      assert.deepEqual(after,past)
      await shot('versions')
      await pro.getByRole('button',{name:'返回工作台'}).first().click()
      const dayAfter = await state(daily)
      assert.deepEqual(dayAfter,dayHistory)
      assert.ok(received.some(x=>x.at==='2026-12-11 11:00:00' && x.price===203.19 && x.id==='none'))
      log.changes.push({tail,moved,past,after,dayHistory,dayAfter})
      assert.deepEqual(log.errors,[])
      return
    }
    await p.goto(base + '/?date=20261211&until=11:00')
    await p.locator('header').first().getByText('个股行情', {exact:true}).click()
    await select('300750')
    await minute.getByText(/91 点/).waitFor()
    await wait(canvas(day), v => v.scope === '300750.SZ|101|none|20261211|11:00')
    await day.scrollIntoViewIfNeeded()
    if (mode === 'gap') {
      const r = await p.request.get(base + '/api/desk?view=minute&date=20261211&code=300750.SZ&until=11:00')
      const m = (await r.json()).rows
      assert.equal(m.length, 91)
      assert.equal(m[30].time, '10:00')
      assert.equal(m[30].close, null)
      assert.ok(m[30].avg > 0 && m[31].close > 0)
      log.minute = m.slice(29, 32)
    }
    if (mode !== 'history') {
      await day.getByLabel('复权',{exact:true}).selectOption('qfq')
      await wait(canvas(day),v=>v.scope.includes('|101|qfq|'))
      await pause(250)
      if (mode === 'reference') {
        await minute.locator('canvas').first().waitFor()
        assert.doesNotMatch(await minute.innerText(), /昨收|[+-]\d+\.\d+%/)
        assert.equal(received.at(-1).pct,null)
        assert.ok(received.at(-1).ma>0)
      }
      if (mode === 'factor') {
        await day.getByText(/因子未知/).first().waitFor()
        assert.equal(received.at(-1).adj,'none')
        assert.equal(received.at(-1).basis,'')
      }
      await shot(mode + '-day')
      await day.getByText(/超级图表/).first().click()
      const c=canvas(pro)
      await wait(c,v=>v.scope.includes('|101|qfq|'))
      assert.equal(received.at(-1).price,203.19)
      if (mode === 'gap') {
        await pro.getByText(/价格不全/).first().waitFor()
        const j = data.get('qfq|300750.SZ|20261211|11:00|101')
        const i = j.bars.findIndex(b => b.day === '2026-12-02')
        assert.ok(i > 0 && j.bars[i].priceGap && j.bars[i].open > 0)
        assert.equal(j.bars[i].close, null)
        const ma = j.series.ma.s1.slice(i-1,i+6)
        assert.ok(ma[0]>0 && ma.slice(1,6).every(v => v === null) && ma[6]>0)
        log.gap = { bar: j.bars[i], ma }
      }
      if (mode === 'reference') {
        await pro.getByText('分时',{exact:true}).first().click()
        const drawer = pro.locator('[aria-label="下方槽位：分时"]')
        await drawer.locator('canvas').first().waitFor()
        assert.doesNotMatch(await drawer.innerText(), /昨收|[+-]\d+\.\d+%/)
        assert.equal(received.at(-1).pct,null)
      }
      if (mode === 'factor') {
        await pro.getByText(/全段显示不复权行情/).first().waitFor()
        assert.equal(received.at(-1).adj,'none')
        assert.equal(received.at(-1).basis,'')
      }
      if (mode === 'unchanged') {
        await pro.getByText(/沿用上一日因子/).first().waitFor()
        assert.equal(received.at(-1).adj,'qfq')
        assert.equal(received.at(-1).basis,'20261211')
      }
      if (mode === 'switch') {
        const change = async (scope) => {
          const s = await wait(c,v=>v.scope===scope)
          log.changes.push(s)
          assert.equal(s.count,420)
        }
        await pro.getByText('周',{exact:true}).first().click()
        await change('300750.SZ|102|qfq|20261211|11:00')
        await pro.getByText('日',{exact:true}).first().click()
        await change('300750.SZ|101|qfq|20261211|11:00')
        await pro.getByText('前复权',{exact:true}).first().click()
        await p.getByText('后复权',{exact:true}).last().click()
        await change('300750.SZ|101|hfq|20261211|11:00')
        assert.notEqual(received.at(-1).price,203.19)
        await p.getByRole('slider',{name:'观察时点'}).press('ArrowLeft')
        await change('300750.SZ|101|hfq|20261211|10:59')
        assert.equal(received.at(-1).cutoff,'10:59')
        await pro.locator('[title^="点击搜索或切换标的"]').click()
        await p.getByLabel('搜索证券',{exact:true}).fill('000001')
        await p.getByRole('button',{name:/SZ000001/}).last().click()
        await change('000001.SZ|101|hfq|20261211|10:59')
        assert.equal(received.at(-1).code,'000001.SZ')
      }
      await shot(mode)
      assert.deepEqual(log.errors,[])
      return
    }
    await shot('desk')
    assert.ok(observe)
    observe()
    await p.getByText(/测试统计失败/).first().waitFor({ state: 'attached' })
    await exercise(day, 'none')
    await day.getByText(/超级图表/).first().click()
    await exercise(pro, 'qfq')
    assert.equal(log.history.length, 6)
    assert.deepEqual(log.errors, [])
  } catch(e) {
    await shot('error')
    console.log('errors',log.errors)
    throw e
  } finally {
    fs.writeFileSync(root+mode+'.json', JSON.stringify({...log,received},null,2))
    await p.unrouteAll({ behavior: 'ignoreErrors' })
    await browser.close()
  }
})().catch(e => { console.error(e); process.exitCode = 1 })
