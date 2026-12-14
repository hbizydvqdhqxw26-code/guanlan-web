// Run against the embedded Go service. No response interception.
const { chromium } = require(process.env.PW || 'playwright')
const assert = require('node:assert/strict'),
  path = require('node:path'),
  fs = require('node:fs')
const base = process.env.WEB_LIVE || 'http://127.0.0.1:17866'
const out = path.join(__dirname,process.env.P0_OUTPUT || '../output/verify')
fs.mkdirSync(out, { recursive: true })
const live = process.argv[2] === 'session'
const evidence = { requests: [], errors: [], responses: [], measure: [], quotes: [] }
;(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const p = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1650, height: 1120 } })
  const api = async (endpoint) => {
    let r = await p.request.get(base + '/api/' + endpoint)
    assert(r.ok(), endpoint)
    return r.json()
  }
  const board = p.locator('[data-panel="板块排行"]').first()
  const snap = async (name) => {
    await p.waitForTimeout(500)
    await p.screenshot({ path: path.join(out, name + '.png') })
  }
  const tag = live ? 'session-' + new Date().toISOString().replaceAll(':', '-') : 'feed-browser'
  const save = () => fs.writeFileSync(path.join(out, tag + '.json'), JSON.stringify(evidence, null, 2))
  p.on('pageerror', (e) => evidence.errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') evidence.errors.push(m.text())
  })
  p.on('response', async (r) => {
    if (r.status() < 400 || !r.url().startsWith(base + '/api/')) return
    const entry = { at: new Date().toISOString(), path: r.url().slice(base.length), status: r.status() }
    evidence.responses.push(entry)
    entry.body = await r.text().catch(() => null)
  })
  p.on('request', (r) => {
    if (r.url().includes('/api/')) evidence.requests.push(r.url().split('/api/')[1])
  })
  try {
    evidence.before = await api('stats')
    if (live) {
      await p.exposeFunction('quoteTiming', async (x) => {
        const { feed } = await api('stats')
        const published = x.at === feed.sampleAt ? feed.samplePublishedMs : x.at === feed.at ? feed.publishedMs : null
        evidence.measure.push({ ...x, published, notifyMs: published ? x.received - published : null })
      })
      await p.addInitScript(() => {
        const data = new Map()
        new PerformanceObserver((list) => {
          for (const e of list.getEntries()) {
            if (e.name === 'quote-received') {
              data.set(e.detail.at, {
                at: e.detail.at,
                received: performance.timeOrigin + e.startTime,
              })
            }
            if (e.name === 'quote-rendered' && data.has(e.detail.at)) {
              const x = data.get(e.detail.at)
              window.quoteTiming({
                ...x,
                render: performance.timeOrigin + e.startTime,
                paintMs: performance.timeOrigin + e.startTime - x.received,
              })
            }
          }
        }).observe({ type: 'mark' })
      })
    }
    await p.goto(base + (live ? '/' : '/?date=20261211&until=11:00'), { waitUntil: 'domcontentloaded' })
    if (live) {
      const end = Date.now() + 1000 * Math.min(1800, Math.max(1, Number(process.argv[3] || 480)))
      let count = 0,
        prev = ''
      while (Date.now() < end) {
        const quote = await api('feed?code=300750.SZ')
        delete quote.observed
        const { feed } = await api('stats')
        // Partial samples advance independently. Keep the symbol's time and coverage.
        const same = feed.date === quote.date && feed.version === quote.version && feed.sampleAt === quote.sampleAt
        const data = same ? { ...feed, ...quote } : quote
        const key = JSON.stringify([data.date, data.started, data.version, data.sampleAt, data.error, data.stale])
        if (key !== prev) {
          if (data.preferLive && !data.error && data.at && !evidence.probe) {
            const desk = await p.request.get(
              base +
                '/api/desk?date=' +
                data.day +
                '&view=minute&code=300750.SZ&asof=' +
                encodeURIComponent(data.at),
            )
            if (desk.ok()) {
              const minute = await desk.json()
              evidence.probe = {
                time: data.end,
                count: minute.rows.length,
                last: minute.rows.at(-1)?.time,
                source: minute.source,
              }
            }
          }
          if (data.at && data.preferLive && count++ % 12 === 0) {
            const resp = await p.request.get(
              base +
                '/api/desk?view=boards&group=industry&date=' +
                data.day +
                '&asof=' +
                encodeURIComponent(data.at),
            )
            if (resp.ok()) {
              const d = await resp.json()
              data.sample = {
                rank: d.rows.find((x) => x.code === 'BK1033'),
                compareFrom: d.compareFrom,
                count: d.rows.length,
              }
            }
          }
          evidence.quotes.push(data)
          prev = key
          save()
        }
        await p.waitForTimeout(1100)
      }
      await snap(tag)
    } else {
      await board.getByText(/11:00:00 成分聚合/).waitFor({ timeout: 90000 })
      await board.locator('[data-quadrant-count]').waitFor()
      await snap('feed-morning')
      await board.getByText('排行', { exact: true }).click()
      const battery = board.locator('tr[data-row-code="BK1033"]')
      await battery.scrollIntoViewIfNeeded()
      evidence.battery = await battery.getAttribute('title')
      assert.match(evidence.battery, /108\/108/)
      assert.match(evidence.battery, /10:45:00/)
      assert.match(evidence.battery, /名次变化 \+8/)
      await battery.click()
      const members = p.locator('[data-panel="板块成分股"]').first()
      await members
        .getByText(/有效 108/)
        .first()
        .waitFor()
      await snap('feed-board')
      await board.locator('header').first().hover()
      await p.getByLabel('放大板块排行', { exact: true }).click()
      const big = p.locator('[data-maximized]')
      await big.getByText('名次变化', { exact: true }).first().waitFor()
      await big.locator('tr[data-row-code="BK1033"]').first().scrollIntoViewIfNeeded()
      await snap('feed-rank')
      await big.getByText('概念', { exact: true }).click()
      await big
        .getByText(/566\/567/)
        .first()
        .waitFor()
      const bshare = big.locator('tr[data-row-code="BK0636"]').first()
      assert.match(await bshare.getAttribute('title'), /有效 0\/78/)
      assert(!(await bshare.textContent()).includes('0.00%'))
      await snap('feed-concepts')
      await p.locator('[aria-label="还原"]').first().click()
      await require('./replay_controls.cjs').setObservation(p, '')
      await board.getByText(/资金覆盖/).waitFor()
      await p.getByRole('status').filter({ hasText: '已覆盖 5,579/5,579' }).first().waitFor()
      await snap('feed-close')
      const prior = await api('stats')
      const frame = await api('feed')
      evidence.idle = frame
      if (!frame.preferLive) {
        assert.equal(frame.version, 0)
        const statuses = await p.evaluate(() =>
          Promise.all(
            [1, 2].map(
              () =>
                new Promise((resolve, reject) => {
                  const stream = new EventSource('/api/versions')
                  stream.onerror = () => {
                    stream.close()
                    reject(new Error('event stream'))
                  }
                  stream.onmessage = (e) => {
                    stream.close()
                    resolve(JSON.parse(e.data))
                  }
                }),
            ),
          ),
        )
        assert(statuses.every((s) => s.phase === frame.phase && s.version === frame.version))
        evidence.statuses = statuses
        await Promise.all(Array.from({ length: 24 }, () => api('feed')))
        const next = await api('stats')
        assert.equal(prior.external, next.external)
        assert.equal(evidence.requests.filter((x) => x.startsWith('versions')).length, 2)
        for (const k of ['rt_k', 'rt_idx_k', 'rt_sw_k', 'rt_min', 'rt_min_daily', 'rt_idx_min_daily'])
          assert.equal(next.tushare[k] || 0, evidence.before.tushare[k] || 0)
      }
    }
    evidence.after = await api('stats')
    if (live) {
      const sections = {}
      for (const f of evidence.quotes)
        if (f.pace) {
          const s = (sections[f.pace] ??= {
            reads: 0,
            duplicates: 0,
            errors: 0,
            stockMs: [],
            computeMs: [],
            ageMs: [],
          })
          s.reads++
          if (f.duplicate) s.duplicates++
          if (f.error) s.errors++
          if (f.stockMs != null) s.stockMs.push(f.stockMs)
          if (f.computeMs != null) s.computeMs.push(f.computeMs)
          if (f.sourceAgeMs != null) s.ageMs.push(f.sourceAgeMs)
        }
      evidence.sections = sections
    }
    assert.deepEqual(evidence.errors, [])
    evidence.ok = true
    console.log('PASS', tag, evidence.battery, evidence.requests.length, evidence.measure.length)
  } catch (e) {
    await snap(tag + '-problem')
    evidence.problem = e.message
    throw e
  } finally {
    save()
    await browser.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
