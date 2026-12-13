const assert = require('node:assert/strict')

async function setObservation(page, until, beforeRelease) {
  const header = page.locator('header').first()
  const slider = page.getByRole('slider', {name: '观察时点'})
  if (!until) {
    await header.getByRole('button', {name: '关闭回放'}).click()
    await slider.waitFor({state: 'hidden'})
    return
  }
  if (!(await slider.count())) await header.getByRole('button', {name: '回放', exact: true}).click()
  const {slots} = await (await page.request.get(new URL('/api/calendar', page.url()).href)).json()
  const index = slots.indexOf(until)
  const current = Number(await slider.inputValue())
  const max = Number(await slider.getAttribute('max'))
  assert(index >= 0 && index <= max, until)
  if (current === index) return
  const box = await slider.boundingBox()
  const x = i => box.x + 8 + (box.width - 16) * i / max
  const y = box.y + box.height / 2
  await page.mouse.move(x(current), y)
  await page.mouse.down()
  try {
    await page.mouse.move(x(index), y, {steps: 32})
    assert.equal(await slider.getAttribute('aria-valuetext'), until)
    if (beforeRelease) await beforeRelease()
  } finally {
    await page.mouse.up()
  }
  await page.waitForURL(url => url.searchParams.get('until') === until)
}
module.exports = {setObservation}
