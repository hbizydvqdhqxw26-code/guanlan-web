// Controlled omissions only: use real local history, drop reference/price data
// and mark the stream stale. Keep these checks separate from live acceptance.
const {chromium} = require(process.env.PW || 'playwright')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const base = process.env.WEB_LIVE || 'http://127.0.0.1:17866'
const out = path.resolve(__dirname, '../output/verify/replay')
fs.mkdirSync(out, {recursive: true})

async function run() {
  const browser = await chromium.launch({channel:'chrome', headless:true})
  const p = await browser.newPage({locale:'zh-CN', viewport:{width:1600,height:1050}})
  const evidence = {mode:'controlled-omissions', errors:[]}
  p.on('console', m => { if(m.type()==='error') evidence.errors.push(m.text()) })
  p.on('pageerror', e => evidence.errors.push(e.message))
  const shot = name => p.screenshot({path: path.join(out, name+'.png')})
  await p.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    const view = url.searchParams.get('view')
    if (url.pathname !== '/api/observe' && !['minute', 'sparks'].includes(view)) return route.continue()
    const response = await route.fetch({timeout: 90000})
    const json = await response.json()
    if (view === 'minute') {
      delete json.prev
    } else if (view === 'sparks') {
      const items = json.series.items
      const missing = items.pop()
      delete items[0].pre_close
      for (const point of items[0].points) delete point.pct
      json.series.errors = {[missing.code]: '分钟缺失'}
      evidence.priced = items[0].code
      evidence.missing = missing.code
    } else {
      json.sampleOnly = true
      json.feed = {stale: true, day:json.previous, error:'受控更新失败', version:100}
    }
    await route.fulfill({response,json})
  })
  try {
    await p.goto(base + '/?date=20261211', {waitUntil:'domcontentloaded'})
    const root = p.locator('[role=status] [role=alert]').first()
    await root.waitFor()
    const warnings = await root.innerText()
    for (const w of ['日期不一致','行情已过期','样本不全','更新失败']) assert(warnings.includes(w))
    await p.locator('header').first().getByText('个股行情', {exact:true}).click()
    const minute = p.locator('[data-panel="分时"]').first()
    await minute.getByText(/最新 15:00/).first().waitFor()
    await minute.locator('canvas').first().waitFor()
    assert.doesNotMatch(await minute.innerText(), /昨收|[+-]\d+\.\d+%/)
    evidence.minute = await minute.innerText()
    const members = p.locator('[data-panel="板块成分股"]').first()
    await members.getByText('小图',{exact:true}).click()
    await members.locator('svg[aria-label="价格分时"] path').first().waitFor({state:'attached'})
    const mini = members.locator('svg[aria-label="价格分时"]').first()
    assert.equal(await mini.locator('line').count(), 0)
    evidence.comparable = await members.locator('svg line[stroke-dasharray="2.5 2.5"]').count()
    assert(evidence.comparable > 1)
    await members.locator('.wb-hatch').first().waitFor({state:'attached'})
    await p.waitForTimeout(400)
    await shot('10-controlled-minute')
    await minute.getByText(/超级图表/).click()
    const chart = p.locator('[data-superchart-showroom]')
    await chart.getByText('分时',{exact:true}).first().click()
    await chart.getByRole('button',{name:'全屏看图'}).click()
    await chart.getByRole('button',{name:'退出全屏'}).waitFor()
    const warning = chart.getByRole('alert').filter({hasText:'行情已过期'})
    await warning.waitFor()
    assert.equal(await warning.innerText(), warnings)
    assert(await warning.evaluate(el => {
      const r = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2))
    }))
    const drawer = chart.locator('[aria-label="下方槽位：分时"]')
    await drawer.getByText(/最新 15:00/).waitFor()
    await drawer.locator('canvas').first().waitFor()
    assert.doesNotMatch(await drawer.innerText(), /昨收|[+-]\d+\.\d+%/)
    evidence.fullscreen = await warning.innerText()
    await p.waitForTimeout(450)
    await shot('11-controlled-fullscreen')
    await chart.getByRole('button',{name:'退出全屏'}).click()
    assert.deepEqual(evidence.errors, [])
    evidence.ok = true
    console.log(evidence)
  } catch (e) {
    await shot('debug-controlled')
    throw e
  } finally {
    fs.writeFileSync(path.join(out,'controlled.json'),JSON.stringify(evidence,null,2))
    await browser.close()
  }
}
run().catch(e => {console.error(e); process.exitCode=1})
