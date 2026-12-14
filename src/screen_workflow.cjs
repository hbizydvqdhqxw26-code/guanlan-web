// Run only against TestScreenLocalMarket's isolated httptest server.
const { chromium } = require(process.env.PW || 'playwright')
const assert = require('node:assert/strict')
const [, , base, day] = process.argv
;(async () => {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--disable-background-networking'],
  })
  const page = await browser.newPage({ viewport: { width: 1680, height: 1030 } })
  const errors = [],
    scans = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (u.pathname === '/api/screen' && u.searchParams.get('view') === 'table') scans.push(u.searchParams)
  })
  page.setDefaultTimeout(12000)
  const a = page.locator('[data-panel="股票筛选"]').first()
  const label = (name) => a.getByLabel(name, { exact: true })
  const text = (el, name) => el.getByText(name, { exact: true }).first()
  try {
    await page.goto(base + '/?date=' + day, { waitUntil: 'domcontentloaded' })
    await page.locator('[data-panel="大盘温度"]').first().waitFor()
    await page.getByLabel('新建布局', { exact: true }).click()
    await page.locator('[data-lib-type="screener"]').click()
    await a.locator('footer.screen-foot').waitFor()
    await label('添加条件').click()
    await label('搜索条件').fill('站上均线')
    await label('选择站上均线').click()
    await label('公式表达式').fill('ma(close,')
    await a.locator('.scan-diagnostics .text-warn').waitFor()
    assert(await text(a, '应用公式').isDisabled())
    await label('公式表达式').fill('close > ')
    await a.locator('.scan-library summary').click()
    await label('搜索函数和字段').fill('简单均线')
    await text(a, 'ma(close,10)').click()
    await a.locator('.scan-library summary').click()
    await a
      .getByText(/编译通过/)
      .first()
      .waitFor()
    await label('预览证券代码').fill('300750.SZ')
    await text(a, '单股预览').click()
    await a
      .locator('output')
      .filter({ hasText: /300750.SZ/ })
      .waitFor()
    console.log('preview', await a.locator('output').innerText())
    const reply = page.waitForResponse(
      (r) => r.url().includes('/api/screen?') && r.url().includes('whole=1') && r.url().includes('formulas'),
    )
    await text(a, '应用公式').click()
    const all = await (await reply).json()
    assert(all.count > 80 && all.count === all.rows.length)
    await a.locator('.scan-proof summary').waitFor()
    await label('收起条件').click()
    const before = scans.length
    await label('下一页').click()
    const row = a.locator('tbody tr').first()
    assert.equal(await row.getAttribute('data-row-code'), all.rows[80].code)
    await a.locator('.scan-proof summary').click()
    assert.match(await a.locator('.scan-proof').innerText(), /组1 命中/)
    await row.click({ button: 'right' })
    await text(page.getByRole('menu'), '超级图表').click()
    const pos = page.locator('[data-chart-position]')
    await pos.waitFor()
    assert.equal(await pos.innerText(), '81 / ' + all.count)
    await page.locator('[data-scan-signal]').filter({ hasText: '单公式命中' }).waitFor()
    await page.locator('[data-superchart] canvas').first().waitFor()
    console.log('chart', await page.locator('[data-scan-signal]').innerText())
    await page.getByRole('button', { name: '下一只', exact: true }).first().click()
    assert.equal(await pos.innerText(), '82 / ' + all.count)
    await page.locator('[data-scan-signal]').filter({ hasText: '单公式命中' }).waitFor()
    await text(page, '返回工作台').click()
    await label('处理筛选结果').click()
    const post = page.waitForResponse((r) => r.url().includes('/api/archive?') && r.request().method() === 'POST')
    await page.getByRole('button', { name: /保存全部命中研究截面/ }).click()
    const saved = await (await post).json()
    assert.equal(saved.id, all.pageId, JSON.stringify(saved).slice(0, 200))
    const archive = await (await page.request.get(base + '/api/archive?date=' + day + '&id=' + saved.id)).json()
    assert.deepEqual(archive.rows, all.rows)
    await label('处理筛选结果').click()
    const savePage = page.waitForResponse((r) => r.url().includes('/api/archive?') && r.request().method() === 'POST')
    await page.getByRole('button', { name: /保存本页研究截面/ }).click()
    const part = await (await savePage).json()
    const local = await (await page.request.get(base + '/api/archive?date=' + day + '&id=' + part.id)).json()
    assert.equal(local.observation.resultId, all.pageId)
    assert.deepEqual(local.rows, all.rows.slice(80, 160))
    await label('处理筛选结果').click()
    await page.getByRole('button', { name: /全部命中存入分组/ }).click()
    const group = page.getByLabel('目标分组', { exact: true })
    await group.fill('选股验收')
    const write = page.waitForResponse((r) => r.url().includes('/api/watch') && r.request().method() === 'POST')
    await group.press('Enter')
    const savedWatch = await (await write).json()
    assert.deepEqual(
      savedWatch.groups.find((x) => x.name === '选股验收').codes,
      all.rows.map((x) => x.code),
    )
    assert.equal(scans.length, before)
    console.log('reused', all.count, 'rows, page, navigation, archive, group extra scans', scans.length - before)
    await label('处理筛选结果').click()
    await text(page, '用全部命中继续筛选').click()
    await a
      .locator('.screen-foot')
      .filter({ hasText: new RegExp('范围\\s*' + all.count) })
      .waitFor()
    assert.equal(scans.at(-1).get('codes').split(',').length, all.count)
    assert.equal(scans.length - before, 1)
    await label('添加条件').click()
    await label('搜索条件').fill('停牌')
    await label('选择停牌').click()
    await text(a.locator('.condition-editor'), '否').click()
    await label('搜索条件').fill('站上均线')
    await label('选择站上均线').click()
    await a
      .getByText(/编译通过/)
      .first()
      .waitFor()
    await text(a, '应用公式').click()
    await label('收起条件').click()
    const select = a.locator('.scan-group').last()
    await select.selectOption('-1')
    await a.locator('.scan-proof summary').filter({ hasText: '2 个有效组' }).waitFor()
    if (await a.locator('.scan-proof:not([open])').count()) await a.locator('.scan-proof summary').click()
    assert.match(await a.locator('.scan-proof').innerText(), /组2/)
    await a.locator('.scan-group').last().selectOption('0')
    await a.locator('.scan-proof summary').filter({ hasText: '1 个有效组' }).waitFor()
    console.log('groups AND -> OR -> AND')
    assert.deepEqual(errors, [])
  } catch (e) {
    console.error(
      'screen',
      ((await a.count()) ? await a.innerText() : await page.locator('body').innerText()).slice(0, 430),
      errors.slice(0, 2),
    )
    console.error('signal', await page.locator('[data-scan-signal]').allTextContents())
    throw e
  } finally {
    await browser.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
