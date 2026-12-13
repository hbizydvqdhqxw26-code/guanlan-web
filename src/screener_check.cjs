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
    requests = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) errors.push(m.text().slice(0, 160))
  })
  p.on('request', (r) => {
    if (r.url().includes('/api/screen?')) requests.push(new URL(r.url()))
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
  const dialog = p.getByRole('dialog').last()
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
  const rule = async (el, field, value, op = '大于等于', unit) => {
    await txt(el, '添加条件').click()
    await label(dialog, '条件字段').selectOption(field)
    if (typeof value === 'boolean') await txt(dialog, value ? '是' : '否').click()
    else {
      await txt(dialog, op).click()
      if (unit) await label(dialog, '金额单位').selectOption(unit)
      await label(dialog, '条件值').fill(String(value))
    }
    await txt(dialog, '应用条件').click()
    await pause(150)
    await ready(el)
  }
  const combo = async (el = a) => {
    await rule(el, 'amount', 1)
    await rule(el, 'float_mv', 150, '小于等于')
    await rule(el, 'turnover', 3)
    await choose(el, '筛选排序字段', '涨跌幅')
    await ready(el)
  }
  const foot = (el) => el.locator('.screen-foot').innerText()
  try {
    await init()
    assert.match(await foot(a), /范围 5583\s+命中 5583\s+未知 0/)
    assert.equal(await rows().count(), 80)
    await shot('normal')
    await rule(a, 'suspended', true)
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
    assert.match(await foot(a), /命中 1077\s+未知 4/)
    await shot('combo')
    const query = requests.at(-1).searchParams
    assert.equal(query.get('minamount'), '100000000')
    assert.equal(query.get('maxfloat_mv'), '15000000000')
    assert.equal(query.get('minturnover'), '3')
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
    await rows().first().click({ button: 'right' })
    await txt(p.getByRole('menu'), '超级图表').click()
    const pos = p.locator('[data-chart-position]')
    await pos.waitFor()
    assert.equal(await pos.innerText(), '81 / 1077')
    const nav = await p.evaluate(() => JSON.parse(localStorage.getItem('guanlan.chart.last.v1')))
    assert.equal(requests.filter((u) => u.searchParams.get('limit') === '6000').length, 1)
    const q = requests.findLast((u) => u.searchParams.get('limit') === '6000')
    assert.equal(q.searchParams.get('fields'), 'code,name')
    const full = await api('screen?' + q.searchParams)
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
      assert.match(await foot(a), /范围 5583\s+命中 1077\s+未知 4\s+2 \/ 14/)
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
    assert.equal(await rows().first().locator('[data-field=turnover]').innerText(), '—')
    await shot('morning')
    await choose(a, '快速列配置', '日内量价')
    await ready()
    for (const f of ['open', 'low', 'vwap', 'amplitude'])
      assert.equal(
        await rows()
          .first()
          .locator('[data-field=' + f + ']')
          .innerText(),
        '—',
      )
    await shot('morning-empty')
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
