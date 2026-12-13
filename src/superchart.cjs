const { chromium } = require(process.env.PW || 'playwright'),
  fs = require('node:fs'),
  assert = require('node:assert/strict'),
  base = process.env.WEB_LIVE || 'http://127.0.0.1:17866',
  root = require('path').join(__dirname, '../output/verify/'),
  log = { errors: [], chart: [], requests: [] }
;(async () => {
  fs.mkdirSync(root, { recursive: true })
  const b = await chromium.launch({ channel: 'chrome', headless: true }),
    p = await b.newPage({ viewport: { width: 1680, height: 1020 }, locale: 'zh-CN' })
  p.setDefaultTimeout(11000)
  const pause = (ms) => p.waitForTimeout(ms),
    at = (sel) => p.locator(sel).first(),
    btn = (t) => p.getByRole('button', { name: t, exact: true }).first(),
    txt = (t) => p.getByText(t, { exact: true }).first(),
    shot = async (n) => {
      await pause(460)
      await p.screenshot({ path: root + 'sc-' + n + '.png' })
    },
    tab = async (n) => p.locator('header').first().getByText(n, { exact: true }).first().click(),
    chart = at('[data-superchart]'),
    backToDesk = chart.locator(':scope > div:first-child').getByRole('button', { name: '返回工作台', exact: true }),
    panel = (n) => at('[data-panel="' + n + '"]')
  p.on('pageerror', (err) => {
    console.error(err.message)
    log.errors.push(err.message)
  })
  p.on('console', (m) => {
    if (m.type() === 'error') log.errors.push(m.text().slice(0, 280))
  })
  p.on('response', async (r) => {
    const u = new URL(r.url())
    if (!u.pathname.startsWith('/api')) return
    log.requests.push(u.pathname + u.search)
    if (!r.ok()) console.log('bad', u.pathname, (await r.text()).slice(0, 220))
    if (u.pathname === '/api/chart') {
      let d = await r.json()
      log.chart.push({
        code: d.code,
        period: d.klt,
        adj: d.adjust,
        len: d.bars?.length,
        from: d.first,
        to: d.through,
        custom: d.custom?.length,
        studies: Object.keys(d.series || {}),
      })
      console.log(d.code, d.klt, d.adjust, d.bars?.length, d.through, d.partialNote)
    }
  })
  const start = async (s = '?date=20261211') => {
    await p.goto(base + '/' + s)
    await panel('大盘温度').waitFor()
    await pause(900)
  }
  const enter = async () => {
    await tab('超级图表')
    await chart.waitFor()
    await pause(1550)
  }
  try {
    const scenario = process.argv[2] || 'linked'
    process.env.SC = scenario
    const stats = () => p.request.get(base + '/api/stats').then((r) => r.json())
    const before = await stats()
    const head = (t) => chart.locator('[title^="' + t + '"]').first(),
      lab = (t) => p.locator('[aria-label*="' + t + '"]').first(),
      canvas = async () => {
        await chart.locator('canvas').first().waitFor({ timeout: 23000 })
        await pause(610)
      },
      go = async (f) => {
        await f()
        await pause(260)
        await canvas()
      },
      pop = async (n) => {
        console.log(n, (await p.locator('body').innerText()).slice(-230))
      }

    const dateInput = p.getByLabel('按日期跳到回放位'),
      openBlind = async () => {
        await head('K 线历史回放').click()
        await txt('从近 70% 处直接回放').click()
        await dateInput.waitFor({ timeout: 30000 })
      },
      check = async (day, period = '101', code = '300750.SZ') => {
        const res = await p.waitForResponse(
          (r) => {
            const u = new URL(r.url())
            return (
              u.pathname === '/api/chart' &&
              u.searchParams.get('date') === day &&
              u.searchParams.get('code') === code &&
              u.searchParams.get('period') === period
            )
          },
          { timeout: 36000 },
        )
        assert(res.ok(), await res.text().then((a) => a.slice(0, 120)))
        const d = await res.json()
        await canvas()
        assert(d.through.slice(0, 10).replaceAll('-', '') <= day)
        log.proof ??= []
        log.proof.push({
          day,
          code,
          period,
          price: d.bars.at(-1).close,
          through: d.through,
          cut: d.cutoff,
          base: d.factorDate,
          macd: d.series?.macd?.hist?.at(-1),
          date: await dateInput.inputValue(),
        })
        return d
      }
    if (scenario.startsWith('trust')) p.setDefaultTimeout(32000)
    const cases = {
      'trust-link': async () => {
        await p.goto(base + '/?date=20261211&until=11:00&chart=300750.SZ')
        await canvas()
        await shot('trust-partial')
        await openBlind()
        await canvas()
        const target = check('20260807')
        await dateInput.fill('2026-08-07')
        const d = await target
        assert.equal(d.bars.at(-1).close, 388.07)
        assert.equal(d.factorDate, '20260807')
        const direct = JSON.parse(
          require('node:child_process').execFileSync(
            'output/guanlan-web.exe',
            [
              'chart',
              'date=20260807',
              'code=300750.SZ',
              'studies=' + JSON.stringify({ ma: { p1: 5, p2: 10, p3: 20, p4: 30, p5: 60 }, vol: { ma1: 5, ma2: 10 } }),
            ],
            { maxBuffer: 3000000 },
          ),
        )
        assert.deepEqual(d, direct)
        log.directEquality = true
        console.log('rerun', d.through, d.bars.at(-1).close, await at('[data-chart-position]').innerText())
        await shot('trust-0807')
        await head('切换单图').click()
        await p.getByText('1×2', { exact: true }).last().click()
        await p.keyboard.press('Escape')
        await pause(930)
        await shot('trust-dual')

        await chart.locator('header button').first().click()
        await p.getByLabel('搜索证券', { exact: true }).fill('000001')

        const switched = check('20260807', '101', '000001.SZ')
        await p.getByText('平安银行', { exact: true }).last().click()
        await switched
        assert.equal(await dateInput.inputValue(), '2026-08-07')
        await pause(920)
        await shot('trust-switch')
        await btn('上一只').click()
        await canvas()
        assert.equal(await at('[data-chart-code]').getAttribute('data-chart-code'), 'sz300750')
        const page = check('20260807')
        await chart.getByText('更早', { exact: true }).first().click()
        const ext = await page
        assert(ext.bars.length > d.bars.length)
        assert.deepEqual(ext.bars.slice(-d.bars.length), d.bars)
        for (const [name, group] of Object.entries(d.series))
          for (const [id, values] of Object.entries(group))
            assert.deepEqual(ext.series[name][id].slice(-values.length), values)
        log.page = ext.bars.length
        const mon = check('20260807', '103')
        await chart.locator('header').getByText('月', { exact: true }).first().click()
        await mon
        const mp = check('20260807', '5')
        await head('切换分钟').click()
        await p.getByText('5分钟', { exact: true }).last().click()
        await mp
        await shot('trust-minute')
        const req = log.requests.slice(log.requests.findIndex((t) => t.includes('date=20260807')))
        assert(req.every((t) => !t.includes('date=') || t.includes('date=20260807')))
        assert(!req.some((t) => t.includes('asof=') || t.includes('boards') || t.includes('members')))
        assert.equal(await dateInput.inputValue(), '2026-08-07')
      },
      'trust-ladder': async () => {
        await start('?date=20261211&until=11:00')
        await tab('盘后')
        await panel('连板天梯').locator('[data-roster="20261211-2"]').first().click()
        await at('dialog').getByText('超级图表').first().click()
        await canvas()
        await btn('下一只').click()
        await canvas()
        log.from = await at('[data-chart-position]').innerText()
        console.log('origin', log.from)
        await shot('trust-tier')
        assert.equal(log.from, '2 / 7')
        const code = (await at('[data-chart-code]').getAttribute('data-chart-code')).slice(2) + '.SZ'
        const older = p.waitForResponse((r) => r.url().includes('/api/chart?') && r.url().includes('count=1020'))
        await chart.getByText('更早', { exact: true }).first().click()
        await older
        await pause(620)
        await openBlind()
        await canvas()
        const readDate = check('20240906', '101', code)
        await dateInput.fill('2024-09-06')
        await readDate
        assert.equal(await dateInput.inputValue(), '2024-09-06')
        await canvas()
        log.into = await at('[data-chart-position]').innerText()
        assert.equal(log.into, '1 / 1')
        assert.equal(await p.locator('[data-panel]').count(), 0)
        assert(await btn('下一只').isDisabled())
        assert(!/二板|2 板|二连板/.test(await chart.innerText()))
        await shot('trust-detach')
        console.log('blind', await dateInput.inputValue(), log.into)
        const st = log.requests.length
        await btn('前进一根').click()
        await pause(900)
        await canvas()
        assert.equal(await dateInput.inputValue(), '2024-09-09')
        log.step = await dateInput.inputValue()
        await shot('trust-step')
        console.log(
          log.step,
          log.requests.slice(st).map((x) => x.slice(0, 71)),
        )
      },
      'trust-intraday': async () => {
        await p.goto(base + '/?date=20261211&until=10:30&chart=300750.SZ')
        await canvas()
        const atTime = async (t, px) => {
          const r = await p.request.get(base + '/api/chart?code=300750.SZ&date=20261211&until=' + t)
          const d = await r.json()
          assert.equal(d.unfinished, true)
          assert.equal(d.bars.at(-1).close, px)
          assert.equal(d.bars.at(-1).turnover, null)
          assert((await chart.innerText()).includes('末柱未完成'))
          assert((await chart.innerText()).includes(px.toFixed(2)))
          await shot('trust-' + t.replace(':', ''))
        }
        await atTime('10:30', 201.82)
        await require('./replay_controls.cjs').setObservation(p, '11:00')
        await pause(620)
        await canvas()
        await atTime('11:00', 203.19)
        await head('切换分钟').click()
        await p.getByText('5分钟', { exact: true }).last().click()
        await canvas()
        await pause(500)
        await openBlind()
        await canvas()
        const hm = (await at('[data-blind-point]').innerText()).match(/(\d{4}-\d{2}-\d{2}) (\d\d:\d\d)/)
        assert(hm)
        const n = log.requests.length
        await chart.locator('header').getByText('日', { exact: true }).first().click()
        await pause(700)
        await canvas()
        await shot('trust-to-day')
        assert(
          log.requests
            .slice(n)
            .filter((t) => t.includes('/chart?'))
            .some((t) => t.includes(hm[1].replaceAll('-', '')) && decodeURIComponent(t).includes('until=' + hm[2])),
        )
        log.minuteCursor = hm[0]
        const [minuteResponse] = await Promise.all([
          p.waitForResponse((r) => new URL(r.url()).searchParams.get('view') === 'minute'),
          chart.getByText('分时', { exact: true }).first().click(),
        ])
        const drawer = await minuteResponse.json()
        assert.equal(drawer.date, hm[1].replaceAll('-', ''))
        assert.equal(drawer.cutoff, hm[2])
        assert(drawer.prev > 0 && drawer.rows.length)
        assert(drawer.rows.every((x) => x.time <= hm[2]))
        log.drawer = {
          date: drawer.date,
          cutoff: drawer.cutoff,
          last: drawer.rows.at(-1).time,
          points: drawer.rows.length,
        }
        await shot('trust-drawer')
      },

      parity: async () => {
        const exec = require('node:child_process').execFileSync,
          read = async (route) => {
            const r = await p.request.get(base + '/api/' + route)
            assert.ok(r.ok(), r.url())
            return r.json()
          }
        const apiStats = () => read('stats')
        const match = async (fn) => {
          const waiter = p.waitForResponse((r) => r.url().includes('/api/chart?'), { timeout: 22000 })
          await fn()
          const res = await waiter
          q = new URL(res.url()).searchParams
          const json = await res.json(),
            args = Array.from(q.entries(), ([k, v]) => k + '=' + v)
          const start = Date.now()
          const cli = JSON.parse(exec('output/guanlan-web.exe', ['chart', ...args], { maxBuffer: 4000000 }))
          assert.deepEqual(cli, json)
          log.equality.push({
            args,
            ms: Date.now() - start,
            rows: json.bars.length,
            last: json.through,
            price: json.bars.at(-1).close,
            MA5: json.rows.at(-1).ma5,
            vol: json.series.vol?.vol.at(-1),
            XYS0: json.rows.at(-1).xys0,
          })
          return json
        }
        let q
        log.equality = []
        // The embedded chart loads the daily series before full screen opens.
        const daily = await match(async () => {
          await start('?date=20261211&until=11:00')
          await tab('超级图表')
        })
        await canvas()
        assert.equal(daily.through, '2026-12-11')
        assert.equal(daily.unfinished, true)
        assert.equal(daily.bars.at(-1).close, 203.19)
        assert.equal(daily.bars.at(-1).turnover, null)
        const exact = await match(async () => {
          await head('切换分钟').click()
          await p.getByText('5分钟', { exact: true }).last().click()
        })
        await canvas()
        assert.equal(exact.through, '2026-12-11 11:00:00')
        assert(exact.bars.every((x) => x.day + ' ' + x.time <= '2026-12-11 11:00'))
        assert(exact.bars.every((x) => x.turnover === null))
        console.log(
          'identical',
          log.equality.map((x) => [x.rows, x.ms, x.last]),
        )
        const before = await apiStats(),
          n = log.requests.length
        const t = Date.now()
        for (let i = 0; i < 3; i++) {
          await chart.getByText('日', { exact: true }).first().click()
          await pause(285)
          await head('切换分钟').click()
          await p.getByText('5分钟', { exact: true }).last().click()
          await pause(285)
        }
        const after = await apiStats(),
          delta = (k) =>
            Object.fromEntries(
              Object.entries(after[k])
                .map(([a, v]) => [a, v - (before[k][a] || 0)])
                .filter((x) => x[1]),
            )
        log.repeat = {
          millisecondsWithWaits: Date.now() - t,
          requests: log.requests.slice(n),
          httpReads: delta('httpReads'),
          dataset: delta('datasets'),
          upstream: delta('tushare'),
          memory: after.memoryHits - before.memoryHits,
        }
        console.log(log.repeat)
        const suspended = await read('chart?code=000972.SZ&date=20261211&adj=raw')
        assert.equal(suspended.through, '2026-12-10')
        const all = JSON.parse(exec('output/guanlan-web.exe', ['indicators'])).indicatorGlossary
        const config = Object.fromEntries(all.map((x) => [x.id, {}]))
        const real = await read(
          'chart?date=20261211&code=300750.SZ&studies=' + encodeURIComponent(JSON.stringify(config)),
        )
        log.indicators = Object.fromEntries(
          Object.entries(real.series).map(([id, g]) => [
            id,
            Object.fromEntries(Object.entries(g).map(([k, v]) => [k, v.filter((x) => x != null).length])),
          ]),
        )
        assert.equal(Object.keys(log.indicators).length, 24)
        log.sourceCounts = Object.fromEntries(
          ['boxUpper', 'tdText', 'volCode', 'xys0', 'fishTierStatus'].map((k) => [
            k,
            real.rows.filter((r) => r[k] != null && r[k] !== '—').length,
          ]),
        )
        assert.ok(log.sourceCounts.xys0 > 0)
        assert.deepEqual(log.repeat.requests, [])
        console.log('coverage', Object.keys(log.indicators).length)
      },
      watch: async () => {
        await start()
        await pause(350)
        console.log(await p.locator('[data-panel]').evaluateAll((es) => es.map((e) => e.dataset.panel)))
        const rank = panel('行情排行').locator('tbody tr').first()
        await rank.click({ button: 'right' })
        await p.getByRole('menu').getByText('超级图表').click()
        await canvas()
        console.log('rank', await at('[data-chart-position]').innerText())
        await shot('ranking')
        await backToDesk.click()
        await tab('个股行情')
        const getWatch = async () => (await (await p.request.get(base + '/api/watch?list=1')).json()).codes,
          prev = await getWatch()
        let added = false,
          expected
        const row = panel('板块成分股').locator('tbody tr').first()
        try {
          await row.click({ button: 'right' })
          const menuText = await p.getByRole('menu').innerText()
          const m = menuText.match(/(sz|bj|sh)(\d{6})/i)
          if (m) expected = m[2] + '.' + m[1].toUpperCase()
          assert.ok(expected)
          const add = p.getByRole('menu').getByText('加入自选')
          if (await add.count()) {
            await add.click()
            added = true
            await pause(730)
          } else await p.keyboard.press('Escape')
          const held = await getWatch()
          if (added) assert.ok(held.includes(expected))
          log.watch = { prior: prev.length, during: held.length }
          console.log(log.watch)
          const wr = panel('自选').locator('tbody tr').first()
          await wr.click({ button: 'right' })
          await p.getByRole('menu').getByText('超级图表').click()
          await canvas()
          await shot('watch')
          assert.match(await chart.innerText(), /自选/)
          await backToDesk.click()
        } finally {
          if (added) {
            const fresh = await getWatch()
            const changed = fresh.filter((c) => !prev.includes(c))
            if (changed.length === 1 && changed[0] === expected && fresh.length === prev.length + 1)
              await p.request.post(base + '/api/watch?code=' + changed[0], {
                headers: { Origin: base, 'X-Guanlan': 'watch' },
              })
          }
          assert.deepEqual(await getWatch(), prev)
        }
      },
      linked: async () => {
        await start()
        const pos = async () => await at('[data-chart-position]').innerText(),
          sym = async () => at('[data-chart-code]').getAttribute('data-chart-code')
        const open = async (row, name) => {
          await row.click({ button: 'right' })
          await p.getByRole('menu').getByText('超级图表', { exact: true }).click()
          await chart.waitFor()
          await canvas()
          const first = await sym()
          const n = await pos()
          console.log(name, n, first)
          assert.ok(parseInt(n.split('/')[1]) > 1)
          await shot(name)
          await go(() => btn('下一只').click())
          assert.notEqual(await sym(), first)
          await go(() => btn('上一只').click())
          assert.equal(await sym(), first)
          log[name] = { position: n, first }
          await p.keyboard.press('ArrowDown')
          await pause(350)
          console.log('arrow', await pos())
          assert.notEqual(await sym(), first)
          await backToDesk.click()
        }
        await open(panel('板块成分股').locator('tbody tr').first(), 'board')
        await tab('盘后')
        await open(panel('四池').locator('tbody tr').first(), 'pool')
        await panel('连板天梯').locator('[data-roster="20261211-2"]').first().click()
        await at('dialog').getByText('超级图表').first().click()
        await canvas()
        console.log('ladder', await pos())
        assert.match(await pos(), /11$/)
        await shot('ladder')
        await backToDesk.click()
        await tab('看盘')
        await panel('板块成分股').locator('[aria-label*="57 只"]').first().click()
        await at('dialog').getByText('超级图表').first().click()
        await canvas()
        console.log('distribution', await pos())
        assert.match(await pos(), /57$/)
        await shot('distribution')
        const selected = await sym()
        await require('./replay_controls.cjs').setObservation(p, '11:00')
        await pause(680)
        await canvas()
        log.afterCutoff = { position: await pos(), code: await sym(), last: log.chart.at(-1)?.to }
        console.log('after cutoff', log.afterCutoff)
        assert.equal(await sym(), selected)
        assert.equal(await pos(), '1 / 1')
        assert.equal(log.afterCutoff.last, '2026-12-11')
        await shot('cutoff-list')
      },
      actions: async () => {
        const selection = async () => p.evaluate(() => JSON.parse(localStorage.getItem('guanlan.chart.prefs')))
        const draw = async () =>
          p.evaluate(() => JSON.parse(localStorage.getItem('guanlan.showroom.drawings.v1') || '[]'))
        const baseCount = async () => log.chart.at(-1)?.len
        await start()
        await enter()
        await canvas()
        await head('打开技术').click()
        await lab('启用 MACD').click()
        await pause(420)
        await lab('启用 捕捞季节').click()
        await pause(400)
        await lab('启用 横盘突破').click()
        await pause(400)
        await lab('关闭技术指标弹窗').click()
        await canvas()
        await p.keyboard.press('Alt+h')
        await p.mouse.click(542, 335)
        await pause(220)
        assert.equal((await draw()).length, 1)
        await p.keyboard.press('Escape')
        await p.mouse.move(630, 420)
        await shot('originals')
        await go(() => chart.getByText('周', { exact: true }).first().click())
        await go(() => chart.getByText('月', { exact: true }).first().click())
        await go(() => chart.getByText('日', { exact: true }).first().click())
        await head('以当前价').click()
        await go(() => p.getByText('后复权', { exact: true }).last().click())
        await shot('hfq')
        await head('原价乘当日').click()
        await go(() => p.getByText('不复权', { exact: true }).last().click())
        await head('原始成交价').click()
        await go(() => p.getByText('前复权', { exact: true }).last().click())
        await head('切换单图').click()
        await p.getByText('1×2', { exact: true }).last().click()
        await p.keyboard.press('Escape')
        await pause(710)
        await p.mouse.move(440, 335)
        await shot('dual')
        console.log('layout', (await selection()).layoutMode)
        await p.reload()
        await panel('大盘温度').waitFor()
        await enter()
        await canvas()
        await shot('reload')
        assert.equal((await draw()).length, 1)
        assert.equal((await selection()).layoutMode, 'split-h')
        console.log('restored', (await draw()).length, (await selection()).layoutMode)
        await head('切换单图').click()
        await p.getByText('单图', { exact: true }).last().click()
        await p.keyboard.press('Escape')
        await head('切换分钟').click()
        await go(() => p.getByText('5分钟', { exact: true }).last().click())
        await shot('5min')
        await p.locator('header select').last().selectOption('11:00')
        await pause(500)
        await canvas()
        await shot('until')
        assert.ok(log.chart.at(-1).to <= '2026-12-11 11:00:00')
        console.log(await baseCount())
      },
      custom: async () => {
        await start()
        await enter()
        await canvas()
        await head('新建自定义').click()
        const uid = 'verify_' + Date.now(),
          name = '验收均线' + uid.slice(-5)
        log.uid = uid
        log.name = name
        for (const [label, text] of [
          ['指标名称', name],
          ['指标短标', 'GL7'],
          ['指标 ID', uid],
          ['一句话解释 summary', '收盘价七期简单移动平均'],
          ['输出 1 key', 'line'],
          ['输出 1 显示名', '七日线'],
          ['输出 1 表达式', 'MA(close,7)'],
        ]) {
          await p.getByLabel(label, { exact: true }).fill(text)
        }
        await pause(990)
        await shot('custom-valid')
        await pop('valid')
        await btn('保存自定义指标').click({ timeout: 4000 })
        await pause(1400)
        await canvas()
        await shot('custom-saved')
        console.log(log.chart.at(-1))
        const d = await (await p.request.get(base + '/api/chart?code=300750.SZ&date=20261211&custom=' + uid)).json()
        const expected = d.bars.slice(-7).reduce((a, x) => a + x.close, 0) / 7
        log.numeric = { expected, value: d.custom[0].series[0].values.at(-1) }
        assert.ok(Math.abs(expected - log.numeric.value) < 1e-6)
        console.log(log.numeric)
        await p.reload()
        await pause(700)
        await enter()
        await canvas()
        assert.equal(log.chart.at(-1).custom, 1)
        const resp = await p.request.post(base + '/api/indicator', {
          headers: { Origin: base, 'X-Guanlan': 'indicator' },
          data: { action: 'delete', spec: { id: uid } },
        })
        assert.ok(resp.ok())
        log.restored = true
      },
      combo: async () => {
        await start()
        await enter()
        await canvas()
        await head('打开技术').click()
        await lab('MA 移动平均线 详细设置').click()
        const input = await p.getByLabel('MA 移动平均线 线1', { exact: true })
        await input.fill('7')
        await input.press('Tab')
        await pause(650)
        await shot('parameters')
        await lab('关闭技术指标弹窗').click()
        await canvas()
        await head('一键切换').click()
        await txt('保存当前指标为组合…').click()
        await p.getByLabel('新指标组合名称').fill('七期均线与成交量')
        await txt('保存当前组合').click()
        await shot('bundle')
        await lab('关闭技术指标弹窗').click()
        await head('一键切换').click()
        await txt('4组原式').click()
        await canvas()
        await p.mouse.move(730, 310)
        await shot('source')
        console.log(log.chart.at(-1))
        await head('一键切换').click()
        await txt('趋势交易').click()
        await canvas()
        await shot('trend')
        console.log(log.chart.at(-1))
        await head('一键切换').click()
        await txt('七期均线与成交量').click()
        await canvas()
        await shot('restore-combo')
        console.log(
          await p.evaluate(() => JSON.parse(localStorage.getItem('guanlan.chart.prefs')).studies.overlays[0].params),
        )
        assert.equal(
          await p.evaluate(() => JSON.parse(localStorage.getItem('guanlan.chart.prefs')).studies.overlays[0].params.p1),
          7,
        )
        await head('叠加大盘').click()
        await p.getByText('+ 上证指数', { exact: true }).click()
        await p.keyboard.press('Escape')
        await pause(2300)
        await shot('compare')
      },
      history: async () => {
        await start()
        await enter()
        await canvas()
        await p.mouse.move(660, 435)
        await p.mouse.wheel(0, 1550)
        await pause(440)
        for (let i = 0; i < 6 && log.chart.at(-1)?.len === 420; i++) {
          await p.mouse.move(160, 410)
          await p.mouse.down()
          await p.mouse.move(1210, 420, { steps: 21 })
          await p.mouse.up()
          await pause(650)
        }
        await canvas()
        await shot('page')
        console.log('depth', log.chart.at(-1))
        assert.ok(log.chart.at(-1).len > 420)
        await chart.getByText('分时', { exact: true }).first().click()
        await pause(720)
        await shot('minute')
        await chart.getByText('盘口', { exact: true }).first().click()
        await pause(350)
        console.log((await chart.innerText()).slice(-130))
        await shot('book')
        await head('一键切换').click()
        await pause(430)
        await pop('combo')
      },
    }
    if (scenario === 'custom' || scenario === 'watch') {
      if (process.env.CHART_TEST_WRITE !== '1')
        throw Error('Enable CHART_TEST_WRITE=1 to create and remove a temporary formula or watch entry')
    }
    try {
      await cases[scenario]()
    } finally {
      if (scenario === 'custom' && log.uid && !log.restored) {
        const list = await p.request.get(base + '/api/indicators').then((r) => r.json())
        if (list.customIndicators.some((x) => x.id === log.uid && x.name === log.name)) {
          const res = await p.request.post(base + '/api/indicator', {
            headers: { Origin: base, 'X-Guanlan': 'indicator' },
            data: { action: 'delete', spec: { id: log.uid } },
          })
          assert.ok(res.ok())
        }
      }
    }
    assert.deepEqual(log.errors, [])
    const after = await stats()
    const delta = (k) =>
      Object.fromEntries(
        Object.entries(after[k])
          .map(([a, v]) => [a, v - (before[k][a] || 0)])
          .filter((x) => x[1]),
      )
    log.stats = Object.fromEntries(['httpReads', 'datasets', 'rawCache', 'tushare'].map((k) => [k, delta(k)]))
    log.stats.memoryHits = after.memoryHits - before.memoryHits
    log.stats.joined = after.joined - before.joined
    log.ok = true

    console.log('errors', log.errors.slice(0, 4))
  } catch (e) {
    log.failure = String(e).slice(0, 480)
    console.log('failed', String(e).slice(0, 550))
    await shot('failure')
    process.exitCode = 1
  } finally {
    fs.writeFileSync(root + 'sc-' + (process.env.SC || 'probe') + '.json', JSON.stringify(log, null, 2))
    await b.close()
  }
})()
