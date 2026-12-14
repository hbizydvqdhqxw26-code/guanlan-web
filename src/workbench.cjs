// Real Chrome + local service only. Run with no arguments for interaction checks.
// Run save, restart the service, then restore to verify browser persistence.
const { chromium } = require(process.env.PW || 'playwright')
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict')
const url = process.env.WEB_LIVE || 'http://127.0.0.1:17866'
const root = path.resolve(__dirname, '../output/verify')
const profile = path.join(root, 'chrome-workspace')
const mode = process.argv[2] || 'interactions',
  details = { mode, errors: [], requests: [] }
async function run() {
  const options = { channel: 'chrome', headless: true, locale: 'zh-CN', viewport: { width: 1680, height: 1190 } }
  const b =
    mode === 'interactions'
      ? await chromium.launch(options)
      : await chromium.launchPersistentContext(profile, options)
  const p = await b.newPage(options)
  const selector = (name) => p.locator('[data-panel="' + name + '"]').first()
  const pause = (ms) => p.waitForTimeout(ms)
  let layout = 0
  const tab = (name) => {
    layout++
    return p.locator('header').first().getByText(name, { exact: true }).first().click()
  }
  const shot = async (name) => {
    await p.mouse.move(5, 3)
    await pause(400)
    await p.screenshot({ path: path.join(root, 'wb-' + name + '.png') })
  }
  const max = async (name) => {
    await selector(name).locator('header').first().hover()
    await p.getByLabel('放大' + name, { exact: true }).click()
    await p.locator('[data-maximized]').waitFor()
  }
  const back = () => p.locator('[aria-label="还原"]').first().click()
  const api = async (route) => (await p.request.get(url + '/api/' + route)).json()
  const saved = () =>
    p.evaluate(() => {
      const v = JSON.parse(localStorage.getItem('wb-react.layouts.v1')),
        l = v.layouts.find((x) => x.id === v.activeLayout)
      return {
        id: l.id,
        title: l.title,
        links: l.links,
        items: l.items.map(({ i, x, y, w, h }) => ({ i, x, y, w, h, type: v.panels[i].type })),
      }
    })
  const persist = () => p.keyboard.press('Control+s').then(() => pause(900))
  const waitText = async (loc, s) => loc.getByText(s, { exact: false }).first().waitFor({ state: 'attached' })
  const fixture = path.join(root, 'saved-layout.json')
  const add = (type) => p.locator('[data-lib-type="' + type + '"]').click()
  const drag = async (loc, dx, dy) => {
    await loc.scrollIntoViewIfNeeded()
    const box = await loc.boundingBox(),
      x = box.x + box.width / 2,
      y = box.y + box.height / 2
    await p.mouse.move(x, y)
    await p.mouse.down()
    await p.mouse.move(x + dx, y + dy, { steps: 15 })
    await pause(240)
    await p.mouse.up()
    await pause(700)
  }
  const errors = details.errors
  p.on('pageerror', (e) => errors.push(e.stack))
  p.on('console', (e) => {
    if (e.type() === 'error' || e.type() === 'warning') errors.push(e.text())
  })
  p.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url() + ' ' + r.status())
  })
  const start = Date.now()
  p.on('request', (r) => {
    const u = new URL(r.url())
    if (u.origin !== url) errors.push(r.url())
    if (u.pathname.startsWith('/api/')) details.requests.push({ layout, t: Date.now() - start, url: u.pathname + u.search })
  })
  p.setDefaultTimeout(30000)
  try {
    details.pid = (await api('stats')).pid
    await p.goto(url + '/?date=20261211')
    await waitText(p.locator('[role=status]').first(), '已覆盖 5,579/5,579')
    details.first = Date.now() - start
    if (mode === 'save') {
      await tab('布局中心')
      await p.getByRole('tab', { name: '预制布局' }).click()
      await shot('layout')
      await p.locator('[aria-label="关闭布局中心"]').click()
      await p.getByLabel('新建布局', { exact: true }).click()
      await add('minute')
      await selector('分时').waitFor()
      await persist()
      const orig = await saved()
      await drag(selector('分时').locator('header').first(), 369, 0)
      const moved = await saved()
      await drag(p.locator('main .react-resizable-handle-se').first(), 135, 98)
      const resized = await saved()
      console.log('layout', orig.items, moved.items, resized.items)
      assert.notEqual(orig.items[0].x, moved.items[0].x)
      assert.ok(moved.items[0].h !== resized.items[0].h || moved.items[0].w !== resized.items[0].w)
      await p.keyboard.press('Control+k')
      await p.keyboard.type('300750')
      await p
        .getByRole('button', { name: /300750.SZ.*宁德时代/ })
        .first()
        .click()
      await add('dayk')
      await waitText(selector('日 K'), '420 根')
      await persist()
      details.layout = await saved()
      assert.equal(details.layout.items.length, 2)
      assert.equal(details.layout.links[1].symbol.code, 'sz300750')
      fs.writeFileSync(fixture, JSON.stringify({ pid: details.pid, layout: details.layout }, null, 2))
      await shot('saved')
    } else if (mode === 'restore') {
      const ref = JSON.parse(fs.readFileSync(fixture))
      assert.notEqual(details.pid, ref.pid)
      details.layout = await saved()
      assert.deepEqual(details.layout, ref.layout)
      await waitText(selector('日 K'), '420 根')
      await waitText(selector('分时'), '241 点')
      await shot('restore')
    } else {
      await selector('超级图表').locator('canvas').first().waitFor()
      const ct = selector('板块成分股'),
        bd = selector('板块排行'),
        k = selector('日 K'),
        m = selector('分时')
      await waitText(ct, '浙江恒威')
      await waitText(bd, '128 / 128')
      details.ready = Date.now() - start
      await shot('market')
      const band = ct.locator('[aria-label*="57 只"]').first()
      await band.click()
      assert.equal(await p.locator('dialog tbody tr').count(), 57)
      await shot('member-list')
      await p.keyboard.press('Escape')
      await max('超级图表')
      await waitText(p.locator('[data-maximized=true]'), '已覆盖 5,579/5,579')
      await shot('superchart')
      await back()
      await add('comparison')
      await max('市场与短线 · 逐日对照')
      await shot('comparison')
      await back()
      await tab('盘中盯盘')
      await waitText(bd, '资金覆盖')
      await shot('intraday')
      await tab('盘后')
      await waitText(selector('四池'), '西安饮食')
      const ladder = selector('连板天梯')
      await ladder.locator('[data-superchart-name="西安饮食"]').first().click()
      assert.ok((await ladder.innerText()).includes('西安饮食'))
      await shot('after')
      for (const [key, n] of [
        ['20261211-1', 42],
        ['20261211-2', 11],
        ['20261210-all', 59],
      ]) {
        await ladder
          .locator('[data-roster="' + key + '"]')
          .first()
          .click()
        const modal = p.locator('dialog')
        await waitText(modal, n + ' 家')
        assert.equal(await modal.locator('tbody tr').count(), n)
        if (key === '20261211-2') await shot('ladder-list')
        await p.keyboard.press('Escape')
      }
      details.rosters = [42, 11, 59]
      for (const [type, num] of [
        ['炸板', 15],
        ['跌停', 6],
        ['昨板', 59],
        ['涨停', 57],
      ]) {
        await selector('四池')
          .getByRole('button', { name: type + ' ' + num, exact: true })
          .click()
        assert.equal(await selector('四池').locator('tbody tr').count(), num)
      }
      await selector('异动观察')
        .getByText(/高点回落/)
        .click()
      await waitText(p.locator('dialog'), '117 家')
      await shot('drawdown')
      await p.keyboard.press('Escape')
      await tab('个股行情')
      await waitText(k, '420 根')
      // Market panels release their readers on unmount. Watch, desk and
      // chart queries must stay shared across the entire sequence of tabs.
      const keys = details.requests.map(({ layout, url }) =>
        /^\/api\/(trend|cycle|pulse)\?/.test(url) ? layout + ':' + url : url,
      )
      assert.equal(new Set(keys).size, keys.length)
      const reads = (route) => keys.filter((url) => url.startsWith(route)).length
      assert.equal(reads('/api/watch?'), 1)
      assert.equal(reads('/api/screen?'), (await api('watch?list=1')).codes.length ? 1 : 0)
      details.throughLayoutSwitches = keys.length
      await p.locator('[aria-label="收起组件库"]').click()
      await max('板块成分股')
      const series = async (label, cap) => {
        const res = label === '小图' ? p.waitForResponse((r) => r.url().includes('view=sparks')) : null
        await ct.getByText(label, { exact: true }).click()
        if (!res) {
          await waitText(ct, '加对照')
          await pause(500)
          assert.equal(details.requests.filter((x) => x.url.includes('view=sparks')).length, 1)
          await shot('overlay')
          return
        }
        const d = await (await res).json()
        const items = d.series.items
        assert.ok(items.length >= cap)
        assert.ok(items.every((x) => x.points.length === 241 && x.points.at(-1).time === '15:00'))
        details[label] = items.length
        await pause(400)
        await shot(label === '小图' ? 'peers' : 'overlay')
      }
      await series('小图', 40)
      await series('叠加', 30)
      await ct.getByText('表格', { exact: true }).click()
      await back()
      // Use the dated battery and CATL fixtures irrespective of market ranking.
      const board = bd.locator('tr[data-row-code="BK1033"]')
      const bk = await board.getAttribute('data-row-code')
      await board.click()
      await waitText(ct, bk)
      await waitText(k, 'dc_daily')
      await waitText(m, '成分股分时')
      details.board = bk
      await shot('board')
      const row = ct.locator('tbody tr').filter({ has: p.locator('[data-superchart-name="宁德时代"]') }),
        stock = await row.locator('td').first().getAttribute('data-superchart-name')
      await row.click()
      await waitText(k, 'Tushare daily')
      await waitText(m, '241 点')
      await p.waitForFunction(() =>
        [...document.querySelectorAll('[data-panel="日 K"] canvas')].some((c) => c.offsetHeight > 85),
      )
      assert.ok((await k.innerText()).includes(stock) && (await m.innerText()).includes(stock))
      assert.ok((await ct.innerText()).includes(bk))
      details.linked = stock
      await k.getByText('周', { exact: true }).click()
      await waitText(k, 'Tushare daily')
      await k.getByText('日', { exact: true }).click()
      await k.locator('select').first().selectOption('qfq')
      await waitText(k, 'Tushare daily')
      const orig = (await api('watch?list=1')).codes || []
      await row.click({ button: 'right' })
      const addWatch = p.getByRole('menu').getByText('加入自选')
      if (await addWatch.isVisible()) {
        await addWatch.click()
        try {
          await waitText(selector('自选'), stock)
          details.watchAdded = stock
          await shot('linked')
        } finally {
          await row.click({ button: 'right' })
          await p.getByRole('menu').getByText('移出自选').click()
          await p.getByRole('dialog', { name: '移出全部自选' }).getByText('确认移除').click()
          await pause(500)
          assert.deepEqual((await api('watch?list=1')).codes || [], orig)
        }
      } else await p.keyboard.press('Escape')
      await row.click({ button: 'right' })
      await p.getByRole('menu').getByText('打开个股行情').click()
      const st = p.locator('[aria-label^="上下文浮窗"]')
      await waitText(st, '241 点')
      await shot('context')
      await p.getByLabel('关闭浮窗').click()
      await require('./replay_controls.cjs').setObservation(p, '11:00')
      await waitText(ct, '2026-12-10 成分')
      await waitText(k, '末柱未完成')
      await waitText(k, '2026-12-11')
      await waitText(m, '11:00')
      assert.ok(!(await m.innerText()).includes('最新 15:00'))
      await shot('cutoff')
      await p.locator('[aria-label="交易日"]').waitFor()
      await p.selectOption('[aria-label=交易日]', '20261208')
      await waitText(ct, '2026-12-07 成分')
      await waitText(k, '末柱未完成')
      await waitText(k, '2026-12-08')
      await waitText(m, '2026-12-08')
      assert.equal(await p.locator('[aria-label=观察时点]').getAttribute('aria-valuetext'), '11:00')
      await shot('switch')
      await require('./replay_controls.cjs').setObservation(p, '')
      await waitText(ct, '2026-12-08 成分')
      await waitText(k, '2026-12-08')
      await waitText(m, '最新 15:00')
    }
    assert.deepEqual(errors, [])
    details.ok = true
  } catch (e) {
    await shot('debug-' + mode)
    console.error(e.message, errors.slice(0, 2))
    throw e
  } finally {
    console.log(JSON.stringify({ ...details, requests: details.requests.length }).slice(0, 700))
    fs.writeFileSync(path.join(root, 'workbench-' + mode + '.json'), JSON.stringify(details, null, 2))
    await b.close()
  }
}
run().catch((e) => {
  console.log(e.stack.slice(-420))
  process.exitCode = 1
})
