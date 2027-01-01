// Optional integration check with a synthetic WAV, a real AudioWorklet and the offline model.
import { test } from 'node:test'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { serve } from '../scripts/serve.mjs'
import { reportQuality, releaseAndCheckTurn, sampleInfo } from './asr-turn.mjs'

test('合成中文 → 模拟扩展按键 → 真实本地转写 → 预览或安全拒绝', async t => {
  const sample = resolve('dist/asr/demo.wav')
  assert.ok(existsSync(sample), '请按 workers/audio/README.md 生成合成语音样本')
  const info = sampleInfo()
  t.diagnostic('合成样本 PCM SHA-256 前 12 位 ' + info.id)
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
  await page.waitForTimeout(Math.max(5100, info.ms + 300))
  assert.equal(posts, 0)
  const text = await releaseAndCheckTurn(t, page)
  assert.equal(posts, 1)
  assert.deepEqual(await page.evaluate(() => window.copies), [])
  assert.deepEqual(errors, [])
  await reportQuality(t, text, info.id)
})
