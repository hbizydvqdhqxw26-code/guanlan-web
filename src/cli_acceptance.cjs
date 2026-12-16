// Node 24. Exercise only a recorded, isolated, settled session with full
// stock, industry, fund and minute data. Never default to the production port.
const assert = require('node:assert/strict')
const {execFile} = require('node:child_process')
const {promisify} = require('node:util')
const {resolve} = require('node:path')
const [port, binary, code = '300750.SZ'] = process.argv.slice(2)
assert.ok(/^\d{5}$/.test(port) && +port >= 20000 && +port <= 65535 && binary,
  'node cli_acceptance.cjs <check port> <path to guanlan-cli.exe> [code]')
const env = {}
for (const k of ['SystemRoot', 'windir', 'TMP', 'TEMP']) if (process.env[k]) env[k] = process.env[k]
const times = []
async function query(command) {
  const start = performance.now()
  const {stdout, stderr} = await promisify(execFile)(resolve(binary), ['--port', port, ...command.split(' ')],
    {env, windowsHide: true, maxBuffer: 48e6, timeout: 60000})
  assert.equal(stderr, '')
  times.push(Math.round(performance.now() - start))
  return JSON.parse(stdout)
}
async function parallel(tasks, workers) {
  let next = 0
  await Promise.all(Array.from({length: workers}, async () => {
    while (next < tasks.length) await tasks[next++]()
  }))
}
async function audit() {
  const id = await query('doctor')
  assert.ok(id.isolated, 'refusing to load-test a live service')
  const market = await query('overview')
  assert.ok(!market.live && !market.sampleOnly && market.cutoff === '15:00')
  assert.equal(market.market.total, market.market.up + market.market.flat + market.market.down)
  const boards = await query('boards')
  const stocks = await query('desk --view stocks')
  const all = new Map(stocks.rows.map(r => [r.code, r]))
  assert.ok(boards.rows.length && all.size > 0 && boards.quoteVersion)
  assert.equal(boards.quoteVersion, stocks.quoteVersion)
  let rows = 0
  await parallel(boards.rows.map(b => async () => {
    const m = await query('members --board ' + b.code)
    assert.equal(m.quoteVersion, boards.quoteVersion)
    assert.equal(m.anchor, boards.anchor)
    const members = m.packet.data.rows
    const d = m.distribution
    const pct = []
    assert.equal(members.length, b.quote.expected)
    for (const x of members) {
      const stock = all.get(x.code)
      assert.equal(x.price ?? null, stock?.close ?? null, x.code)
      assert.equal(x.change_pct ?? null, stock?.pct ?? null, x.code)
      if (x.comparable !== false && x.change_pct != null) pct.push(x.change_pct)
    }
    pct.sort((a,b) => a-b)
    const n = pct.length
    assert.equal(n, b.quote.count)
    assert.equal(n, d.known)
    if (n) {
      const median = (pct[(n-1)>>1] + pct[n>>1]) / 2
      assert.ok(Math.abs(median - d.median) < .000051)
      assert.ok(Math.abs(100 * pct.filter(v => v > 0).length / n - d.share) < .005001)
    }
    assert.equal(d.median ?? null, b.quote.memberMedianPct ?? null)
    assert.equal(d.share ?? null, b.quote.share ?? null)
    rows += members.length
  }), 8)
  const fields = ' --fields code,name,price,change_pct,amount,suspended,is_st'
  const full = await query('scan --whole 1' + fields)
  assert.equal(full.rows.length, all.size)
  const filtered = 'scan --is_st false --suspended false --minamount 100000000 --minchange_pct 3 --sort change_pct' + fields
  const target = full.rows.filter(x => x.is_st === false && x.suspended === false &&
    x.amount >= 1e8 && x.change_pct >= 3).sort((a,b) => b.change_pct - a.change_pct || a.code.localeCompare(b.code))
  const sorted = await query(filtered + ' --whole 1')
  assert.deepEqual(sorted.rows, target)
  assert.equal(sorted.scopeCount, sorted.count + sorted.miss + sorted.unknown)
  assert.deepEqual((await query(filtered + ' --top 37')).rows, target.slice(0,37))
  assert.deepEqual((await query(filtered + ' --tail 2')).rows, target.slice(-2))
  const minute = await query('minute --code ' + code + ' --tail 1')
  const chart = 'chart --code ' + code + ' --count 60 --adj qfq'
  const bars = await query(chart)
  const price = all.get(code).close
  assert.equal(minute.rows[0].close, price)
  assert.equal(bars.bars.at(-1).rawClose, price)
  const pulse = await query('pulse --panels 1')
  const prev = await query('pulse --panels 1 --side previous --tail 3')
  assert.deepEqual(prev.rows, pulse.previousRows.slice(-3))
  assert.ok(prev.rows.length)
  const tasks = [
    ['doctor', s => s.isolated && s.pid === id.pid],
    ['overview', s => s.market.up === market.market.up && s.date === market.date],
    ['overview --date ' + market.previous, s => s.date === market.previous && s.market.total > 0],
    ['quote ' + code, s => s.rows[0].price === price],
    ['boards --top 3', s => s.rows[0].code === boards.rows[0].code && s.quoteVersion === stocks.quoteVersion],
    ['members --board ' + boards.rows[0].code + ' --top 3', s => s.distribution.known === boards.rows[0].quote.count],
    [filtered + ' --limit 10', s => s.count === target.length && s.selection.truncated === (s.count > 10)],
    [chart + ' --path series.macd.hist --tail 1', s => s.rows[0].value === bars.series.macd.hist.at(-1)],
    ['pulse --panels 1 --tail 1', s => s.rows[0].up === pulse.rows.at(-1).up],
    ['desk --view flow --top 1', s => s.rows[0].close === all.get(s.rows[0].code).close]
  ]
  const load = {}
  for (const n of [1,8,16]) {
    const start = times.length
    await parallel(Array.from({length: n === 1 ? 30 : 200}, (_,i) => async () => {
      const [cmd,ok] = tasks[i % tasks.length]
      assert.ok(ok(await query(cmd)), cmd)
    }), n)
    const ms = times.slice(start).sort((a,b) => a-b)
    load[n] = {queries: ms.length, p50: ms[ms.length>>1], p95: ms[Math.ceil(ms.length*.95)-1], max: ms.at(-1)}
  }
  console.log(JSON.stringify({date: market.date, boards: boards.rows.length, members: rows,
    securities: all.size, matched: sorted.count, queries: times.length, milliseconds: load}))
}
audit().catch(err => {console.error(err.message.slice(0,400), err.stack.split('\n').slice(-3));process.exitCode = 1})
