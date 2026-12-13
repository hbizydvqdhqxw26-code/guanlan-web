// Read-only acceptance against a local service with the embedded workbench.
const { chromium } = require(process.env.PW || 'playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const base = process.env.WEB_LIVE || 'http://127.0.0.1:17866'
const out = path.join(__dirname, '../output/session-close')
fs.mkdirSync(out, { recursive: true })

async function check() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1680, height: 1080 } })
  const evidence = { errors: [], observations: [] }
  page.on('pageerror', e => evidence.errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') evidence.errors.push(m.text()) })
  const read = async (route, suffix) => {
    const r = await page.request.get(base + '/api/' + route + '?date=20261211' + suffix, { timeout: 120000 })
    const body = await r.json()
    assert(r.ok(), route + ' ' + (body.error || r.status()))
    assert.equal(body.date, '20261211')
    return body
  }
  try {
    for (const replay of [true, false, true]) {
      const suffix = replay ? '&until=15:00' : ''
      const stock = '&code=920000.BJ' + suffix
      const m = await read('minute', stock)
      const daily = await read('chart', stock + '&period=D&adj=raw')
      const bars = await read('chart', stock + '&period=1&adj=raw')
      const market = await read('observe', suffix)
      const pulse = await read('pulse', suffix + '&panels=1')
      const record = { replay, stage: market.stage, cutoff: market.cutoff, source: market.market.source,
        minuteTime: m.minuteTime, minuteClose: m.minuteClose, officialClose: m.officialClose,
        chart: daily.bars.at(-1).rawClose, through: bars.through, details: pulse.closeDetails?.length, warnings: pulse.differences?.length }
      evidence.observations.push(record)
      console.log(record)
      assert.equal(market.replay, replay)
      assert.equal(market.cutoff, '15:00')
      assert.equal(m.rows.at(-1).tradeTime, '2026-12-11 15:00:00')
      assert.equal(m.minuteClose, 9.56)
      assert.equal(bars.minuteClose, 9.56)
      assert.equal(m.officialClose, replay ? undefined : 9.53)
      assert.equal(bars.officialClose, m.officialClose)
      assert.equal(record.chart, replay ? 9.56 : 9.53)
      assert(bars.through < m.minuteTime)
      assert.equal(record.details, replay ? undefined : 263)
      assert.equal(record.warnings, replay ? undefined : 0)
      if (evidence.observations.length === 3) break
      await page.goto(base + '/?date=20261211' + suffix, { waitUntil: 'domcontentloaded' })
      const status = page.getByRole('status').filter({ hasText: '2026-12-11' }).first()
      await status.waitFor({ timeout: 120000 })
      const trigger = status.getByRole('button', { name: '行情状态详情' })
      if (await trigger.count()) await trigger.click()
      await page.getByText(/15 分钟重算/).first().waitFor({ timeout: 120000 })
      assert.doesNotMatch(await status.innerText(), /股分钟末价与日线不同/)
      await page.screenshot({ path: path.join(out, replay ? 'replay.png' : 'close.png') })
      if (replay) {
        assert.match(await status.innerText(), /15:00.*回放/)
        assert.equal(await page.getByText(/数据详情/).count(), 0)
      } else {
        await page.getByText(/15 分钟重算.*数据详情/).click()
        const details = page.getByRole('dialog')
        await details.getByText('9.53 / 9.56', { exact: true }).first().waitFor()
        assert.match(await details.innerText(), /263 家/)
        await page.screenshot({ path: path.join(out, 'details.png') })
      }
    }
    assert.deepEqual(evidence.errors, [])
  } finally {
    fs.writeFileSync(path.join(out, 'close-browser.json'), JSON.stringify(evidence, null, 2))
    await browser.close()
  }
}
check().catch(e => { console.error(e); process.exitCode = 1 })
