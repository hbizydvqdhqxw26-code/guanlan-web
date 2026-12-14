// Chrome regression with the actual 2026-12-11 close and 11:00 replay. No intercepted requests.
const { chromium } = require(process.env.PW || 'playwright'),
  assert = require('node:assert/strict'),
  fs = require('node:fs')
const base = process.env.WEB_LIVE || 'http://127.0.0.1:17866'
const out = require('node:path').join(__dirname, process.env.P0_OUTPUT || '../output/verify/screener') + '/'
fs.mkdirSync(out, { recursive: true })
;(async () => {
  const b = await chromium.launch({ channel: 'chrome', headless: true })
  const p = await b.newPage({ viewport: { width: 1610, height: 1040 }, locale: 'zh-CN' })
  p.setDefaultTimeout(20000)
  const errors = [],
    requests = [],
    distributions = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) errors.push(m.text().slice(0, 160))
  })
  p.on('request', (r) => {
    const url = new URL(r.url())
    if (url.pathname !== '/api/screen' || url.searchParams.get('view') !== 'table') return
    if (url.searchParams.get('sort') === 'code' && url.searchParams.get('limit') === '6000') {
      distributions.push(url.searchParams.get('fields'))
    } else requests.push(url)
  })
  const api = async (path) => {
    const res = await p.request.get(base + '/api/' + path)
    assert(res.ok(), path)
    return res.json()
  }
  const pause = (n) => p.waitForTimeout(n)
  const label = (parent, name) => parent.getByLabel(name, { exact: true })
  const txt = (parent, name) => parent.getByText(name, { exact: true }).first()
  const add = (type) => p.locator('[data-lib-type="' + type + '"]').click()
  const screen = p.locator('[data-panel="股票筛选"]'),
    a = screen.nth(0)
  const rows = (el = a) => el.locator('tbody tr')
  const first = async (el = a) => rows(el).first().getAttribute('data-row-code')
  const shot = async (name, el = a) => {
    await p.mouse.move(1, 1)
    await pause(200)
    await el.screenshot({ path: out + name + '.png' })
  }
  const ready = async (el = a) => {
    await el.locator('footer.screen-foot').waitFor()
    await pause(100)
  }
  const init = async () => {
    await p.goto(base + '/?date=20261211')
    await p.locator('[data-panel="大盘温度"]').first().waitFor()
    await label(p, '新建布局').click()
    await add('screener')
    await ready()
  }
  const choose = async (el, field, opt) => {
    await label(el, field).click()
    await p.getByRole('option', { name: opt }).first().click()
    await pause(140)
  }
  const search = async (el, q) => {
    const f = label(el, '筛选证券')
    await f.fill(q)
    await f.press('Enter')
    await pause(160)
    await ready(el)
  }
  const work = a.locator('.condition-work')
  const firstRule = async (field, value) => {
    await label(a, '选择' + field).click()
    await txt(a.locator('.condition-options'), value).click()
    await ready()
  }
  function bound(query,field,key){
    const v=JSON.parse(query.get('where')||'{}').any?.flatMap(g=>g.all).find(x=>x.field===field)?.[key]
    return v==null?null:String(v)
  }
  const confirmed = async (min, initial) => {
    const url = requests.at(-1)
    assert.equal(bound(url.searchParams,'turnover','min'), min)
    const v = await api('screen?' + url.searchParams)
    assert.ok((await foot(a)).includes('命中 ' + v.count))
    if (initial) assert.equal(v.count, initial)
    return v.count
  }
  const combo = async () => {
    await txt(a.locator('.screen-rules'), '成交额').click()
    await txt(a.locator('.condition-options'), '≥ 1亿元').click()
    await ready()
    await firstRule('流通市值', '≤ 150亿元')
    const previous = distributions.length
    await firstRule('换手率', '≥ 3%')
    await choose(a, '筛选排序字段', '涨跌幅')
    await ready()
    await confirmed('3', 1077)
    await a.locator('.condition-plot').filter({ hasText: '1710 / 1710' }).waitFor()
    await shot('three')
    await label(a, '停用换手率条件').click()
    await ready()
    const paused = await confirmed(null)
    assert.ok(paused > 1077)
    await shot('paused')
    await label(a, '启用换手率条件').click()
    await ready()
    await confirmed('3', 1077)
    const n = requests.length
    await label(a, '条件值').fill('4')
    assert.equal(n, requests.length)
    await label(a, '应用条件').click()
    await ready()
    const adjusted = await confirmed('4')
    assert.ok(adjusted < 1077)
    const plot = a.locator('.condition-hist')
    const bins = await plot
      .locator('button')
      .evaluateAll((es) => es.map((e) => Number(e.getAttribute('aria-label').match(/，(\d+) 只/)[1])))
    assert.equal(
      bins.reduce((a, b) => a + b),
      1710,
    )
    await plot.locator('button').nth(4).click()
    await label(a, '下限').waitFor()
    const sample = await api(
      'screen?view=table&date=20261211&minamount=100000000&maxfloat_mv=15000000000&fields=turnover&limit=6000',
    )
    const from = Number(await label(a, '下限').inputValue()),
      to = Number(await label(a, '上限').inputValue())
    const picked = sample.rows.filter((r) => r.turnover >= from && r.turnover <= to).length
    assert.ok(
      picked >= bins[4] && (await a.locator('.condition-plot').innerText()).includes('区间内 ' + picked + ' 只'),
    )
    const handle = label(a, '换手率分布上限')
    const box = await handle.boundingBox()
    await p.mouse.move(box.x + 6, box.y + 6)
    await p.mouse.down()
    await p.mouse.move(box.x + 100, box.y + 6, { steps: 15 })
    await p.mouse.up()
    await pause(150)
    const lo = await label(a, '下限').inputValue(),
      hi = await label(a, '上限').inputValue()
    assert.ok(+hi > +lo)
    assert.equal(n + 1, requests.length)
    await label(a, '应用条件').click()
    await ready()
    const interval = await confirmed(lo)
    assert.equal(bound(requests.at(-1).searchParams,'turnover','max'), hi)
    await shot('interval')
    assert.deepEqual(distributions.slice(previous), ['code,turnover'])
    console.log({ paused, adjusted, lo, hi, interval })
    await firstRule('换手率', '≥ 3%')
    await label(a, '收起条件').click()
    await ready()
  }
  async function combinedScreen() {
    const dialog = p.getByRole('dialog').last()
    const maximize = async (el = a) => {
      await el.locator('header').first().hover()
      await label(el, '放大股票筛选').click()
      await p.locator('[data-maximized]').waitFor()
      await pause(350)
    }
    const restore = async () => {
      await label(p, '还原').first().click()
      await pause(350)
    }

    const pickField = async (el, name) => {
      if (!(await el.locator('.condition-work').count())) await label(el, '添加条件').click()
      if (await label(el, '查找其他条件').count()) await label(el, '查找其他条件').click()
      if (!(await label(el, '选择' + name).count())) await label(el, '搜索条件').fill(name)
      await label(el, '选择' + name).click()
      await el.locator('.condition-heading strong').filter({ hasText: name }).waitFor()
    }
    const rule = async (el, field, value, op = 'min') => {
      await pickField(el, field)
      if (typeof value === 'boolean') await txt(el.locator('.condition-editor'), value ? '是' : '否').click()
      else {
        await label(el, '比较方式').selectOption(op)
        await label(el, '条件值').fill(String(value))
        await label(el, '应用条件').click()
      }
      await pause(180)
      await ready(el)
    }
    const closeCond = async (el = a) => {
      if (await label(el, '收起条件').count()) await label(el, '收起条件').click()
    }

    await label(p, '新建布局').click()
    await add('screener')
    await ready()
    await maximize()
    const waitRows = async () => {
      await pause(400)
      await ready()
      console.log(await foot(a))
    }
    const fx = async (name) => {
      if (!(await label(a, '搜索条件').count())) await label(a, '添加条件').click()
      await label(a, '搜索条件').fill(name)
      await label(a, '选择' + name).click()
      await label(a, '技术模板').waitFor()
      assert.equal(await label(a, '技术模板').inputValue(), name)
    }
    const apply = async () => {
      await txt(a, '应用公式').click()
      await waitRows()
    }
    await rule(a, '昨日涨停', true)
    await rule(a, '触板未封', true)
    await rule(a, '换手率', 3, 'gt')
    await choose(a, '快速列配置', '短线与资金')
    await waitRows()
    assert.equal(await rows().count(), 4)
    await shot('shortline')
    await txt(a, '清空条件').click()
    await choose(a, '快速列配置', '近期表现')
    await waitRows()
    await rule(a, '20日涨幅', '0', 'gt')
    await fx('近期涨停')
    await apply()
    await fx('站上均线')
    await apply()
    await label(a, '清除条件搜索').click()
    await txt(a.locator('.condition-categories'), '技术与公式').click()
    await shot('history')
    assert.match(await foot(a), /命中 292/)
    await fx('自定义公式')
    await label(a, '公式列名').fill('偏离MA20%')
    await label(a, '公式表达式').fill('(close / ma(close,20) - 1) * 100')
    await txt(a, '按此排序').click()
    await apply()
    await shot('numeric')
    assert.equal(await first(), '002268.SZ')
    await txt(a, '清空条件').click()
    await closeCond()
    await choose(a, '证券范围', '指定代码')
    await label(p, '证券代码集合').fill(
      '300750.SZ,000001.SZ,600519.SH,688027.SH,601869.SH,002685.SZ,002786.SZ,000858.SZ,300146.SZ,601318.SH,300059.SZ,002594.SZ',
    )
    await txt(dialog, '应用范围').click()
    await choose(a, '快速列配置', '基础行情')
    await waitRows()
    await fx('底确认')
    await apply()
    await fx('箱体突破')
    await apply()
    await label(a, '切换箱体突破(1)连接方式').click()
    await waitRows()
    await label(a, '清除条件搜索').click()
    await txt(a.locator('.condition-categories'), '技术与公式').click()
    await shot('signal')
    assert.ok((await rows().allTextContents()).some((s) => s.includes('华东重机')))
    assert.ok((await rows().allTextContents()).some((s) => s.includes('汤臣倍健')))
    await closeCond()
    await restore()
    await shot('signal-normal')
    await txt(a, '清空条件').click()
    await maximize()
    await fx('均线多头')
    await apply()
    await fx('超过历史均量')
    await apply()
    await fx('MACD 金叉')
    await apply()
    await label(a, '切换MACD 金叉(12,26,9)连接方式').click()
    await waitRows()
    assert.ok((await rows().allTextContents()).some((s) => s.includes('宁德时代')))
    await shot('macd')
    await closeCond()
    await restore()
    await require('./replay_controls.cjs').setObservation(p, '11:00')
    await a.locator('.screen-foot').filter({ hasText: '11:00' }).waitFor({ timeout: 60000 })
    await maximize()
    await shot('replay-history')
    console.log('replay', await foot(a))
    await restore()
  }
  const foot = (el) => el.locator('.screen-foot').innerText()
  try {
    await init()
    assert.match(await foot(a), /范围 5583\s+命中 5583\s+不满足 \d+\s+未知 0/)
    assert.equal(await rows().count(), 80)
    await shot('normal')
    await label(a, '添加条件').click()
    await label(a, '搜索条件').fill('停牌')
    await label(a, '选择停牌').click()
    await txt(a.locator('.condition-editor'), '是').click()
    await ready()
    await label(a, '收起条件').click()
    assert.equal(await rows().count(), 4)
    await choose(a, '快速列配置', '身份与估值')
    await ready()
    console.log('suspended', await rows().allTextContents())
    assert.equal(
      await a
        .locator('[data-field=suspended]')
        .allTextContents()
        .then((v) => v.join('')),
      '是是是是',
    )
    await shot('suspended')
    await txt(a, '清空条件').click()
    await choose(a, '快速列配置', '基础行情')
    await combo()
    assert.match(await foot(a), /命中 1077\s+不满足 \d+\s+未知 4/)
    await shot('combo')
    const query = requests.at(-1).searchParams
    assert.equal(bound(query,'amount','min'), '100000000')
    assert.equal(bound(query,'float_mv','max'), '15000000000')
    assert.equal(bound(query,'turnover','min'), '3')
    assert.equal(query.get('sort'), 'change_pct')
    assert.equal(query.get('order'), 'desc')
    const front = await api('screen?' + requests.at(-1).searchParams)
    assert.equal(await rows().last().getAttribute('data-row-code'), front.rows[79].code)
    await rows().last().click()
    await p.keyboard.press('ArrowDown')
    await a.locator('tr[aria-selected=true][data-row-code="300695.SZ"]').waitFor()
    assert.equal(await first(), '300695.SZ')
    await shot('page-2')
    await p.keyboard.press('ArrowUp')
    await a.locator('tr[aria-selected=true][data-row-code="' + front.rows[79].code + '"]').waitFor()
    await p.keyboard.press('ArrowDown')
    await a.locator('tr[aria-selected=true][data-row-code="300695.SZ"]').waitFor()
    // The initial workspace may also read an existing watchlist with limit=6000.
    const beforeChart = requests.length
    await rows().first().click({ button: 'right' })
    await txt(p.getByRole('menu'), '超级图表').click()
    const pos = p.locator('[data-chart-position]')
    await pos.waitFor()
    assert.equal(await pos.innerText(), '81 / 1077')
    const nav = await p.evaluate(() => JSON.parse(localStorage.getItem('guanlan.chart.last.v1')))
    assert.equal(requests.length,beforeChart)
    const full=front
    assert.deepEqual(
      nav.list.map((r) => r.code),
      full.rows.map((r) => r.code.slice(-2).toLowerCase() + r.code.slice(0, 6)),
    )
    await p.locator('[data-superchart] canvas').first().waitFor({ timeout: 30000 })
    await pause(850)
    await shot('chart', p.locator('[data-superchart]'))
    await p.keyboard.press('ArrowUp')
    await pause(350)
    assert.equal(await pos.innerText(), '80 / 1077')
    await p.keyboard.press('ArrowDown')
    await pause(350)
    assert.equal(await pos.innerText(), '81 / 1077')
    await txt(p, '返回工作台').click()
    await ready()
    console.log('chart', nav.list.length, nav.list[80])
    for (const group of ['日内量价', '身份与估值', '基础行情']) {
      await choose(a, '快速列配置', group)
      await ready()
      assert.match(await foot(a), /范围 5583\s+命中 1077\s+不满足 \d+\s+未知 4\s+2 \/ 14/)
      assert.equal(await first(), '300695.SZ')
    }
    await require('./replay_controls.cjs').setObservation(p, '11:00')
    await a.locator('.screen-foot').filter({ hasText: '11:00' }).waitFor({ timeout: 65000 })
    console.log('replay conditions', await foot(a))
    await txt(a, '清空条件').click()
    await search(a, '宁德时代')
    const data = await api('screen?' + requests.at(-1).searchParams)
    console.log('morning', data.rows[0])
    assert.equal(data.rows[0].price, 203.19)
    assert.equal(data.rows[0].amount, 4113340148.66)
    assert.equal(data.rows[0].change_pct, 0.5294)
    assert.equal(data.rows[0].volume_ratio_rt, 1.2555)
    assert.equal(await rows().first().locator('[data-field=turnover]').innerText(), '0.48%')
    assert.equal(await rows().first().locator('[data-field=volume_ratio_rt]').innerText(), '1.26')
    assert.equal(await rows().first().locator('[data-field=volume_ratio]').count(), 0)
    await shot('morning')
    await choose(a, '快速列配置', '日内量价')
    await ready()
    for (const [field, value] of Object.entries({
      open: '198.80',
      low: '197.80',
      vwap: '200.66',
      amplitude: '2.79%',
    })) {
      assert.equal(
        await rows()
          .first()
          .locator('[data-field=' + field + ']')
          .innerText(),
        value,
      )
    }
    await shot('morning-prices')
    await require('./replay_controls.cjs').setObservation(p, '')
    await combinedScreen()
    assert.deepEqual(errors, [])
    console.log('requests', requests.length, 'errors', errors.slice(0, 5))
  } catch (e) {
    console.log(e.stack.slice(0, 1200), errors.slice(0, 4), requests.map((r) => r.search).slice(-2))
    await p.screenshot({ path: out + 'error.png' })
    process.exitCode = 1
  } finally {
    await b.close()
  }
})()
