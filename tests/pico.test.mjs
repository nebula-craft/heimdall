import { test } from 'node:test'
import assert from 'node:assert/strict'
import { json } from 'node:stream/consumers'
import { chromium } from 'playwright-core'

test('离线 F13 台架只统计当前组，保留异常记录', async t => {
  const browser = await chromium.launch(process.env.CHROME_PATH ?
    { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 375, height: 760 } })
  page.setDefaultTimeout(3000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await page.goto(new URL('../hardware/pico/bench.html', import.meta.url).href)
  assert.deepEqual(errors, [])
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
  const client = await page.context().newCDPSession(page)
  const edge = (type, autoRepeat = false) => client.send('Input.dispatchKeyEvent', {
    type, autoRepeat, key: 'F13', code: 'F13', windowsVirtualKeyCode: 0x7c,
  })
  const toggle = () => page.click('#toggle')
  await edge('rawKeyDown')  // Before the counter starts.
  await page.selectOption('#stage', 'short')
  await toggle()
  await page.keyboard.press('a')
  await page.keyboard.press('F8')
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F13' })))
  assert.equal(await page.textContent('#down'), '0')
  for (let i = 0; i < 10; i++) {
    await edge('rawKeyDown')
    await edge('rawKeyDown', true)
    await edge('keyUp')
  }
  await toggle()
  assert.equal(await page.textContent('#pairs'), '10 / 10')
  assert.equal(await page.textContent('#note'), '')
  await page.selectOption('#stage', 'long')
  await toggle()
  await edge('keyUp')
  await edge('rawKeyDown')
  await edge('rawKeyDown')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  assert.match(await page.textContent('#note'), /页面失焦/)
  await edge('keyUp')  // Cannot repair a missing edge after focus loss.
  await page.selectOption('#stage', 'timeout')
  await toggle()
  for (let i = 0; i < 2; i++) {
    await edge('rawKeyDown')
    await edge('keyUp')
  }
  await toggle()
  await page.selectOption('#stage', 'idle')
  await toggle()
  await toggle()
  await page.clock.install()
  await toggle()
  await page.clock.fastForward(30_100)
  await toggle()
  const file = page.waitForEvent('download')
  await page.click('#export')
  const stream = await (await file).createReadStream()
  const { source, runs } = await json(stream)
  assert.equal(source, 'browser-f13')
  assert.equal(runs.length, 5)
  assert.deepEqual([runs[0].down, runs[0].up, runs[0].repeats], [10, 10, 10])
  assert.equal(runs[0].events.length, 20)
  assert.ok(runs[0].holdsMs.every(ms => ms >= 0))
  assert.deepEqual(runs[1].errors, [
    '松开缺少对应按下', '未松开又收到按下', '页面失焦，本组需重测', '结束时未收到松开', '配对数与计划不符',
  ])
  assert.match(runs[2].errors[0], /偏离 30 秒/)
  assert.deepEqual(runs[3].errors, ['静置不足 30 秒'])
  assert.deepEqual(runs[4].errors, [])
  assert.ok(runs[4].elapsedMs >= 30000)
  assert.deepEqual(errors, [])
})
