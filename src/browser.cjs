const { chromium } = require(process.env.PW || 'playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const root = 'http://127.0.0.1:17866/'
const dir = __dirname + '/../output/verify/'
async function run() {
  fs.mkdirSync(dir, { recursive: true })
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN' })
  const log = { errors: [], timing: [], calls: 0, externalBrowser: [] }
  page.on('console', (m) => {
    if (m.type() === 'error') log.errors.push(m.text())
  })
  page.on('pageerror', (e) => log.errors.push(e.message))
  page.on('request', (req) => {
    if (!req.url().startsWith(root)) log.externalBrowser.push(req.url())
    if (req.url().includes('/api/')) log.calls++
  })
  page.setDefaultTimeout(45000)
  const loc = (s) => page.locator(s).first()
  const wait = async (s) => loc(s).waitFor({ state: 'visible' })
  const click = async (s) => loc(s).click()
  const shot = async (n) => {
    await page.screenshot({ path: dir + 'web-' + n + '.png' })
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert.ok(overflow <= 1, n + ' horizontal overflow ' + overflow)
    console.log(n, 'OK')
  }
  const open = async (k, sel) => {
    const start = performance.now()
    await click('nav a[href^="#' + k + '?"]')
    await wait(sel)
    log.timing.push([k, Math.round(performance.now() - start)])
  }
  const text = async (s) => loc(s).innerText()
  const selected = async (k) => wait('[data-val="' + k + '"].on')
  const tab = async (k) => {
    await click('[data-val="' + k + '"]')
    await selected(k)
  }
  const api = async (name) => await (await page.request.get(root + 'api/' + name)).json()
  let starred = false
  try {
    const start = performance.now()
    await page.goto(root + '#market?date=20261211')
    await wait('#dist canvas')
    log.firstMarketMs = Math.round(performance.now() - start)
    assert.match(await text('main'), /2,924/)
    await shot('market')
    await click('button[data-step="1"]')
    await page.getByText('4,671', { exact: true }).first().waitFor()
    await click('button[data-step="-1"]')
    await page.getByText('2,924', { exact: true }).first().waitFor()
    await click('.ticker:nth-child(2)')
    await wait('.ticker:nth-child(2).active')
    await tab(20)
    await click('tr[data-sector="百货"]')
    await wait('tr[data-sector="百货"].sel')
    await open('screen', '#filters')
    await shot('screen')
    await click('[data-preset="1"]')
    await wait('[data-preset="1"].on')
    assert.match(await text('main'), /42 只命中/)
    await shot('first')
    await click('th[data-sort="pct"]')
    await page.waitForURL(/sort=pct/)
    await wait('#filters')
    const downloading = page.waitForEvent('download')
    await click('[data-export]')
    const download = await downloading
    const raw = fs.readFileSync(await download.path(), 'utf8')
    assert.equal(raw.trim().split(/\r?\n/).length, 43)
    await click('[data-preset="5"]')
    await wait('[data-preset="5"].on')
    await wait('tr[data-code]')
    await page.fill('input[name="minpct"]', '5')
    await click('#filters [type="submit"]')
    await page.waitForURL(/minpct=5/)
    await wait('tr[data-code]')
    await open('sentiment', '.cards')
    await shot('sentiment')
    for (const k of ['zb', 'dt', 'yzt', 'lhb']) {
      await tab(k)
      await wait('tbody tr')
    }
    await click('tr[data-seat="000530.SZ"]')
    await wait('dialog tbody tr')
    await shot('seats')
    await click('[data-close]')
    await open('sectors', '#relation canvas')
    await page.fill('#findBoard', '电池')
    await click('tr[data-sector="电池"]')
    await wait('tr[data-sector="电池"].sel')
    assert.match(await text('main'), /109 \/ 109/)
    assert.match(await text('main'), /0\.28%/)
    await shot('sectors')
    await tab('bins')
    await wait('#relation canvas')
    await tab('concept')
    await page.fill('#findBoard', '人形机器人')
    await click('tr[data-sector="人形机器人"]')
    await wait('tr[data-sector="人形机器人"].sel')
    await shot('concept')
    await click('a[href*="BK1184.DC"]')
    await wait('#filters')
    assert.match(await text('main'), /352 只命中/)
    const exportReady = page.waitForEvent('download')
    await click('[data-export]')
    const members = await exportReady
    assert.equal(
      fs
        .readFileSync(await members.path(), 'utf8')
        .trim()
        .split(/\r?\n/).length,
      353,
    )
    await open('live', 'table tbody tr')
    await wait('[data-val="out"]')
    await shot('live')
    await tab('out')
    await shot('out')
    await page.fill('#search input', '300750')
    await click('#suggest [data-code="300750.SZ"]')
    await wait('#chart canvas')
    await wait('#book .split')
    await shot('stock')
    const orig = (await api('watch')).codes
    if (!orig.includes('300750.SZ')) {
      await click('[data-star]')
      await wait('[data-star].gold')
      starred = true
      await page.reload()
      await wait('[data-star].gold')
      await click('[data-star]')
      await wait('[data-star]:not(.gold)')
      starred = false
      assert.deepEqual((await api('watch')).codes, orig)
    }
    for (const k of ['qfq', 'hfq', 'raw', 'W', 'M', 'D', 'macd', 'kdj', 'rsi']) {
      await tab(k)
      await wait('#chart canvas')
    }
    await shot('rsi')
    for (const kind of ['notice', 'report']) {
      await click('[data-paper="' + kind + '"]')
      await wait('dialog a[target="_blank"]')
      assert.match(await loc('dialog a').getAttribute('href'), /^https:\/\/data\.eastmoney\.com\//)
      await shot(kind)
      await click('[data-close]')
    }
    await tab('min')
    await wait('#chart canvas')
    assert.equal(await text('#replayTime'), '15:00')
    assert.equal(await loc('#replay').inputValue(), '241')
    await shot('minute')
    await loc('#replay').press('Home')
    assert.equal(await text('#replayTime'), '09:30')
    await click('#play')
    await page.waitForFunction(() => document.querySelector('#replay').value > 2)
    await click('#play')
    await loc('#replay').press('End')
    assert.equal(await text('#replayTime'), '15:00')
    await open('history', '#history canvas')
    await shot('history')
    await tab('30')
    assert.equal(await page.locator('main tbody tr').count(), 30)
    await tab('track')
    await wait('#anchor')
    await shot('track')
    await open('market', '#dist canvas')
    await click('button[data-name="西安饮食"]')
    await wait('[data-star="000721.SZ"]')
    await open('market', '#dist canvas')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    await wait('#dist canvas')
    await shot('mobile')
    for (const [k, selector] of [
      ['sectors', '#relation canvas'],
      ['sentiment', '.cards'],
      ['stock', '#chart canvas'],
      ['screen', '#filters'],
      ['history', '#history canvas'],
    ]) {
      await open(k, selector)
      await shot('narrow-' + k)
    }
    assert.deepEqual(log.errors, [])
    assert.deepEqual(log.externalBrowser, [])
    log.passed = true
  } finally {
    if (starred && ((await api('watch')).codes || []).includes('300750.SZ'))
      await page.request.post(root + 'api/watch?code=300750.SZ', {
        headers: { Origin: root.slice(0, -1), 'X-Guanlan': 'watch' },
      })
    fs.writeFileSync(dir + 'browser.json', JSON.stringify(log, null, 2))
    if (log.errors.length) console.log(log.errors)
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
