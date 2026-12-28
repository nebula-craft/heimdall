// Optional integration check with a synthetic WAV, a real AudioWorklet and the offline model.
import { test } from 'node:test'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { serve } from '../scripts/serve.mjs'

test('合成中文 → 模拟扩展按键 → 真实本地转写 → 单实例预览', async t => {
  const sample = resolve('dist/asr/demo.wav')
  assert.ok(existsSync(sample), '请按 workers/audio/README.md 生成合成语音样本')
  const server = serve(0)
  t.after(() => server.close())
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  assert.ok((await (await fetch(origin + '/api/voice')).json()).available, '请先安装本机模型')
  const browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
      '--use-file-for-fake-audio-capture=' + sample + '%noloop'],
  })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 980 } })
  const errors = []
  let posts = 0
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', route => {
    const req = route.request()
    if (req.method() === 'POST') posts++
    if (req.url().startsWith(origin + '/')) return route.continue()
    errors.push('unexpected external request')
    return route.abort()
  })
  await page.addInitScript(() => {
    window.copies = []
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: text => window.copies.push(text) } })
  })
  await page.goto(origin)
  await page.addScriptTag({ url: '/packages/extension/content.js' })
  await page.fill('#instruction', '')
  await page.click('#voice')
  // Enabling voice now waits for the local model's one-time process initialization.
  await page.waitForSelector('#voice[aria-pressed=true]', { timeout: 30_000 })
  const buttons = page.locator('article button')
  await buttons.last().hover()
  await page.waitForTimeout(1100)
  await page.keyboard.down('F8')
  await page.waitForSelector('#level:visible', { timeout: 5000 })
  await buttons.first().hover()
  await page.waitForTimeout(5100)
  assert.equal(posts, 0)
  const start = performance.now()
  await page.keyboard.up('F8')
  await page.waitForFunction(() => document.querySelector('#voice-status').textContent.includes('已转写'), null, { timeout: 16000 })
  t.diagnostic('松开至可编辑约 ' + Math.round(performance.now() - start) + ' ms（单次）')
  assert.equal(await page.inputValue('#instruction'), '下移十二不对十六像素手机上别动')
  assert.deepEqual(await buttons.evaluateAll(nodes => nodes.map(b => b.offsetTop)), [24, 40])
  assert.match(await page.textContent('#feedback'), /撤回 12/)
  assert.match(await page.textContent('#draft'), /post-02\.read/)
  assert.doesNotMatch(await page.textContent('#draft'), /12|十二/)
  assert.ok(await page.isEnabled('#copy'))
  assert.equal(posts, 1)
  assert.deepEqual(await page.evaluate(() => window.copies), [])
  assert.deepEqual(errors, [])
})
