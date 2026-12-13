// Requires the local service, Chrome and Playwright. No mocks or route interception.
const { chromium } = require(process.env.PW || 'playwright')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const out = path.resolve(__dirname, '../output/verify')
fs.mkdirSync(out, { recursive: true })
const base = process.env.WEB_LIVE || 'http://127.0.0.1:17866'
const report = { views: [], errors: [], drill: [] }

;(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const p = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1560, height: 1080 } })
  const req = []
  p.setDefaultTimeout(12000)
  const status = async () => (await p.request.get(base + '/api/stats')).json()
  const shot = async (name) => {
    await p.mouse.move(4, 4)
    await p.waitForTimeout(250)
    await p.screenshot({ path: path.join(out, 'desk-' + name + '.png') })
  }
  const close = async () => {
    await p.keyboard.press('Escape')
    await p.locator('dialog').waitFor({ state: 'hidden' })
  }
  const dialog = p.locator('dialog')
  const group = async (selector, count) => {
    const before = await status()
    await p.click(selector)
    if (count) await dialog.locator('tbody tr').first().waitFor()
    assert.equal(await dialog.locator('tbody tr').count(), Math.min(80, count))
    const title = await dialog.locator('div').first().innerText()
    assert.ok(title.includes(count + ' 家'), title)
    const after = await status()
    report.drill.push({ title, requests: req.splice(0), external: after.external - before.external })
    stats = after
  }
  p.on('request', (r) => {
    const u = new URL(r.url())
    if (u.origin !== new URL(base).origin) report.errors.push('foreign origin ' + u.origin)
    if (u.pathname.startsWith('/api/')) req.push(u.pathname.slice(5) + u.search)
  })
  p.on('response', (r) => {
    if (r.status() >= 400) report.errors.push(r.status() + ' ' + r.url())
  })
  p.on('pageerror', (e) => report.errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') report.errors.push(m.text())
  })
  let stats = await status()
  report.pid = stats.pid
  const cal = await (await p.request.get(base + '/api/calendar')).json()
  report.defaultDay = cal.date
  stats = await status()
  const view = async (day, until, up, down, zt, action, name) => {
    const start = Date.now()
    await action()
    await p.waitForFunction(
      ([day, until]) =>
        document.querySelector('[role=status]')?.innerText.includes('已覆盖') &&
        document
          .querySelector('[role=status]')
          .innerText.replaceAll('-', '')
          .includes(day + ' ' + until) &&
        document.querySelectorAll('[data-panel="大盘温度"] canvas').length >= 2 &&
        document.querySelector('[data-rung="2"]') &&
        document.querySelector('[data-panel="超级图表"] canvas'),
      [day, until || '15:00'],
      { timeout: 155000 },
    )
    const ms = Date.now() - start
    await p.waitForTimeout(200)
    const metric = async (id) =>
      parseInt(
        (
          await p
            .locator('[data-metric=' + id + '] b')
            .first()
            .innerText()
        ).replaceAll(',', ''),
        10,
      )
    const values = [await metric('up_count'), await metric('down_count'), await metric('zt_count')]
    const calls = req.splice(0)
    const now = await status()
    const delta = (key) =>
      Object.fromEntries(
        Object.entries(now[key])
          .map(([k, n]) => [k, n - (stats[key][k] || 0)])
          .filter(([, n]) => n),
      )
    const record = {
      httpReads: delta('httpReads'),
      datasets: delta('datasets'),
      tushare: delta('tushare'),
      rawCache: delta('rawCache'),
      memoryHits: now.memoryHits - stats.memoryHits,
      name,
      day,
      until,
      ms,
      values,
      calls,
      external: now.external - stats.external,
      joined: now.joined - stats.joined,
      diskHits: now.diskHits - stats.diskHits,
    }
    stats = now
    report.views.push(record)
    console.log(JSON.stringify(record))
    if (up != null) assert.equal(values[0], up)
    if (down != null) assert.equal(values[1], down)
    assert.equal(values[2], zt)
    const marketCalls = calls.filter(
      (c) => !c.startsWith('calendar') && !c.startsWith('desk') && !c.startsWith('watch') && !c.startsWith('chart?') && c !== 'indicators',
    )
    assert.deepEqual(marketCalls.map((c) => c.split('?')[0]).sort(), ['cycle', 'observe', 'pulse', 'trend'])
    assert.equal(new Set(calls).size, calls.length)
    for (const c of calls.filter((c) => !c.startsWith('calendar') && !c.startsWith('watch') && c !== 'indicators')) {
      const q = new URLSearchParams(c.split('?')[1])
      assert.equal(q.get('date'), day)
      assert.equal(q.get('until') || '', until)
    }
    if (name) await shot(name)
  }
  try {
    await view(
      '20261211',
      '',
      2924,
      2479,
      57,
      () => p.goto(base + (cal.date === '20261211' ? '' : '/?date=20261211')),
      'market',
    )
    assert.equal(await p.evaluate(() => !!(window.go || window.runtime || window.wails)), false)
    const indexButtons = p.locator('[data-panel="大盘温度"] button[title^="切换到"]')
    assert.equal(await indexButtons.count(), 5)
    await indexButtons.nth(1).click()
    await p
      .locator('[aria-label*="深证成指"][role="img"] canvas')
      .first()
      .hover({ position: { x: 145, y: 60 } })
    await indexButtons.nth(0).click()
    await p.locator('[data-panel=大盘温度] header').first().hover()
    await p.click('[aria-label="放大大盘温度"]')
    await p.waitForTimeout(300)
    const w = await p.locator('[data-maximized]').boundingBox()
    assert.ok(w.width > 1400)
    await p.click('[aria-label="还原"]')
    await group('[data-rung="4"]', 4)
    await dialog.locator('tbody tr').first().click()
    assert.ok((await dialog.locator('[data-trail]').innerText()).includes('3 板'))
    assert.equal(report.drill.at(-1).requests.length, 0)
    await shot('failure')
    await close()
    await group('[data-view="distribution-strip"] button[aria-label*="1991"]', 1991)
    await dialog.getByText('下一页').click()
    assert.match(await dialog.innerText(), /81–160/)
    assert.equal(report.drill.at(-1).requests.length, 1)
    await close()
    await p.locator('header').first().getByRole('button', {name:'回放', exact:true}).click()
    await p.getByRole('status').filter({hasText: '15:00 · 回放'}).first().waitFor()
    await p.waitForLoadState('networkidle')
    req.length = 0
    const time = (value) => require('./replay_controls.cjs').setObservation(p, value)
    const date = (value) => p.selectOption('[aria-label=交易日]', value)
    await view('20261211', '11:00', 1332, 4049, 37, () => time('11:00'), 'morning')
    const body = await p.locator('main').innerText()
    assert.ok(body.includes('-6.52%') && body.includes('触板未封') && !body.includes('封单王'))
    await group('[data-metric=down_count]', 4049)
    assert.match(report.drill.at(-1).requests[0], /until=11%3A00/)
    await close()
    await view('20261211', '', 2924, 2479, 57, () => time(''), '')
    await p.click('[aria-label=切换主题]')
    await view('20261204', '', 460, 5096, 37, () => date('20261204'), 'down')
    await group('[data-outcome="limit_down"]', 14)
    await shot('loss-list')
    await close()
    await view('20261208', '', 5235, 312, 108, () => date('20261208'), 'up')
    await view('20261209', '', 1024, 4463, 53, () => date('20261209'), 'reverse')
    await p.setViewportSize({ width: 1366, height: 900 })
    await p.waitForTimeout(350)
    const sizes = await p.evaluate(() => [
      document.documentElement.scrollWidth - innerWidth,
      ...[...document.querySelectorAll('[data-panel]')].map((x) => x.clientWidth),
    ])
    assert.ok(sizes[0] === 0 && sizes.slice(1).every((w) => w > 290 && w <= 1366), sizes.join())
    report.widths = sizes
    assert.deepEqual(report.errors, [])
    report.ok = true
  } catch (e) {
    console.error(e)
    await shot('debug-react')
    process.exitCode = 1
  } finally {
    fs.writeFileSync(path.join(out, 'workbench-verification.json'), JSON.stringify(report, null, 2))
    console.log(report.drill, report.errors)
    await browser.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
