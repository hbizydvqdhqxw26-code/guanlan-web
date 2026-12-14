// Controlled publications. Keep the actual backend's full screen responses;
// attach a deterministic version to replay/close data at the HTTP boundary.
// Run after watch_check, with the same isolated data and a restarted process.
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path')
const { chromium } = require(process.env.PW || 'playwright')
const base = process.env.WEB_LIVE
assert.equal(process.env.WATCH_TEST_COPY, 'yes')
assert.match(base, /^http:\/\/127\.0\.0\.1:17963$/)
const out = path.join(__dirname, process.env.P0_OUTPUT || '../output/verify/watch')
;(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const p = await browser.newPage({ viewport: { width: 1610, height: 1040 }, locale: 'zh-CN' })
  p.setDefaultTimeout(15000)
  const calls = [],
    errors = []
  let active = 0,
    peak = 0,
    version = 1,
    fail = false
  const time = (v) => 'controlled-' + v
  const until = (v) => (v % 2 ? '11:00' : null)
  const pause = (n) => p.waitForTimeout(n)
  const shot = async (name) => {
    await pause(250)
    await p.screenshot({ path: path.join(out, 'controlled-' + name + '.png') })
  }
  const refresh = async (v) => {
    version = v
    await p.evaluate(() => window.dispatchEvent(new Event('market-calendar')))
    await pause(700)
  }
  const book = await (await p.request.get(base + '/api/watch?list=1')).json()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.clock.install()
  await p.route('**/api/calendar*', async (r) => {
    const data = await (await r.fetch()).json()
    await r.fulfill({
      json: { ...data, date: '20261211', phase: '交易中', preferLive: false, stage: 'stage' + version },
    })
  })
  await p.route('**/api/observe?*', async (r) => {
    const data = await (await r.fetch()).json()
    await r.fulfill({ json: { ...data, live: true, at: time(version) } })
  })
  await p.route('**/api/screen?*', async (r) => {
    const url = new URL(r.request().url()),
      q = url.searchParams
    const stamp = q.get('asof')
    if (!stamp) return r.continue()
    const v = Number(stamp.split('-')[1])
    const member = q.has('formulas') && q.get('fields') === 'code,name'
    const item = { member, v, start: Date.now(), fx: JSON.parse(q.get('formulas') || '[]').length }
    calls.push(item)
    if (fail && member) {
      item.failed = true
      return r.fulfill({ status: 422, json: { error: '快照已过期' } })
    }
    q.delete('asof')
    if (until(v)) q.set('until', until(v))
    if (member) {
      active++
      peak = Math.max(peak, active)
    }
    const response = await r.fetch({ url: String(url) })
    const data = await response.json()
    if (member) active--
    Object.assign(item, {
      count: data.count,
      elapsed: Date.now() - item.start,
      built: data.history?.preparation?.built,
      reused: data.history?.preparation?.reused,
      hit: data.history?.resultHit,
    })
    await r.fulfill({ response, json: { ...data, replay: false, live: true, asof: stamp, asOf: data.cutoff } })
  })
  const panel = p.locator('[data-panel="自选"]')
  const add = async (name) => {
    await p.locator('[data-lib-type="watchlist"]').click()
    const w = panel.last()
    await w.getByLabel('切换自选名单', { exact: true }).click()
    await p.locator('.list-actions').getByRole('button', { name }).click()
    await w.locator('.watch-stamp').filter({ hasText: '计算于' }).waitFor({ timeout: 45000 })
    await w.locator('footer').waitFor()
  }
  const counts = () => calls.filter((x) => x.member).length
  async function tick() {
    await p.clock.fastForward(61000)
    await pause(1500)
  }
  try {
    assert.equal(book.groups[0].codes.length, 401)
    assert.equal(book.boards.length, 2)
    await p.goto(base + '/?date=20261211')
    await p.locator('[data-panel="大盘温度"]').first().waitFor()
    await p.getByLabel('新建布局', { exact: true }).click()
    await add('三信号')
    await add('三信号')
    await add('完整信号')
    assert.equal(counts(), 2)
    await refresh(2)
    assert.equal(counts(), 2)
    assert.ok(calls.some((x) => !x.member && x.v === 2))
    await shot('new-quotes')
    await tick()
    await panel.first().locator('.watch-stamp').filter({ hasText: '成员 234 ' }).waitFor()
    await panel.last().locator('.watch-stamp').filter({ hasText: '成员 401 ' }).waitFor()
    assert.equal(counts(), 4)
    await tick()
    assert.equal(counts(), 4)
    fail = true
    await refresh(3)
    await tick()
    await panel.first().getByRole('alert').filter({ hasText: '保留上次成员' }).waitFor()
    assert.match(await panel.first().locator('.watch-stamp').innerText(), /成员 234 /)
    await shot('failed')
    fail = false
    await Promise.all([
      panel.first().getByLabel('刷新成员', { exact: true }).click(),
      panel.last().getByLabel('刷新成员', { exact: true }).click(),
    ])
    await panel.first().locator('.watch-stamp').filter({ hasText: '成员 100 ' }).waitFor()
    await panel.last().locator('.watch-stamp').filter({ hasText: '成员 221 ' }).waitFor()
    await shot('recovered')
    assert.equal(peak, 1)
    assert.equal(counts(), 8)
    const done = calls.length
    await p.getByLabel('新建布局', { exact: true }).click()
    await refresh(4)
    await tick()
    assert.equal(calls.length, done)

    // A desk survives a layout switch for 45 s. Finish the old HTTP read
    // after returning to the layout, with no further publication to wake it.
    const tab = await p.locator('[role="tablist"][aria-label="布局"] [aria-selected="true"]').first().innerText()
    const first = p.waitForRequest((r) => new URL(r.url()).searchParams.get('view') === 'stocks')
    const release = Promise.withResolvers()
    const ranks = []
    await p.route('**/api/desk?*', async (r) => {
      const url = new URL(r.request().url())
      const q = url.searchParams
      if (q.get('view') !== 'stocks') return r.continue()
      const at = q.get('asof')
      ranks.push(at)
      q.delete('asof')
      if (at === time(4)) {
        await release.promise
      } else q.set('until', '11:00')
      const data = await (await r.fetch({ url: String(url) })).json()
      await r.fulfill({ json: { ...data, at } })
    })
    await p.locator('[data-lib-type="ranking"]').click()
    await first
    await p.getByLabel('新建布局', { exact: true }).click()
    await refresh(5)
    await p.getByRole('tab', { name: tab, exact: true }).click()
    await p.locator('[data-panel="行情排行"]').waitFor()
    release.resolve()
    const top = p.locator('[data-panel="行情排行"] tbody tr').first()
    await top.filter({ hasText: '398.05' }).waitFor()
    await pause(350)
    assert.deepEqual(ranks, [time(4), time(5)])
    assert.deepEqual(errors, [])
    console.log('passed', counts(), 'member requests, including errors, peak', peak, 'quotes', calls.length - counts())
  } catch (e) {
    console.log(e.stack.slice(0, 680), calls.slice(-3), errors)
    await shot('error')
    process.exitCode = 1
  } finally {
    fs.writeFileSync(path.join(out, 'publication-check.json'), JSON.stringify({ calls, peak, errors }, null, 2))
    await browser.close()
  }
})()
