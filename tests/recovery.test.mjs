import { test } from 'node:test'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { serve } from '../scripts/serve.mjs'
import { reportQuality, releaseAndCheckTurn, sampleInfo } from './asr-turn.mjs'

const venv = resolve('dist/asr/venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
const real = process.env.HEIMDALL_REAL_ASR === '1'
const python = existsSync(venv) ? venv : process.platform === 'win32' ? 'python' : 'python3'

test('6a/6c/6d · Chrome 编辑与失焦连续中止后，同一 Python 进程第三轮正常回填', {
  timeout: 120_000,
}, async t => {
  const info = real ? sampleInfo() : null
  t.diagnostic(real ? '真实模型 · 合成样本 PCM SHA-256 前 12 位 ' + info?.id : '真实 Python 管道与固定文本替身')
  const children = []
  const server = serve(0, {
    installed: () => true,
    launch() {
      const child = spawn(python, ['-I', ...(real ? ['workers/audio/transcribe.py', '--persistent']
        : ['tests/worker-probe.py'])], { stdio: ['pipe', 'pipe', 'ignore'] })
      children.push(child)
      return child
    },
  })
  t.after(() => { server.close(); server.closeAllConnections() })
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
      ...(real ? ['--use-file-for-fake-audio-capture=' + resolve('dist/asr/demo.wav') + '%noloop'] : [])],
  })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 980 } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(() => {
    // A virtual mic may feed silence for longer than a fixed 650 ms hold.
    // Observe the same RMS gate as Press without retaining any audio.
    window.AudioWorkletNode = class extends AudioWorkletNode {
      constructor(...args) {
        super(...args)
        const meter = window.capture = { audible: 0 }
        this.port.addEventListener('message', ({ data }) => {
          if (data.rms > 0.005) meter.audible += data.pcm.length
        })
      }
    }
    window.copies = 0
    Object.defineProperty(navigator, 'clipboard', { value: { writeText() { window.copies++ } } })
  })
  await page.goto(origin)
  await page.addScriptTag({ url: '/packages/extension/content.js' })
  await page.fill('#instruction', '')
  await page.click('#voice')
  await page.waitForSelector('#voice[aria-pressed=true]', { timeout: 35000 })
  const [worker] = children
  const check = async () => {
    const response = await fetch(origin + '/api/voice')
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { available: true, generation: 1 })
    assert.equal(children.length, 1)
  }
  await check()
  const nodes = page.locator('article button')
  async function hold(ms) {
    await nodes.last().hover()
    await page.keyboard.down('F8')
    await page.waitForSelector('#level:visible', { timeout: 5000 })
    await nodes.first().hover()
    if (ms) await page.waitForTimeout(ms)
    await page.waitForFunction(() => window.capture?.audible >= 1600, null, {
      timeout: Math.max(5000, info?.ms ?? 0),
    })
  }
  for (const cancel of [
    () => page.fill('#instruction', '保留人工修改'),
    () => page.evaluate(() => window.dispatchEvent(new Event('blur'))),
  ]) {
    // Hold back the reply only. Real fetch, abort, TCP, stdin and stdout pipes.
    worker.stdout.pause()
    const closed = Promise.withResolvers()
    server.prependOnceListener('request', (req, res) => {
      assert.equal(req.method, 'POST')
      res.once('close', () => closed.resolve(res.writableFinished))
    })
    await hold(650)
    const posted = page.waitForRequest(req => req.method() === 'POST' &&
      req.url() === origin + '/api/voice', { timeout: 5000 })
    await page.keyboard.up('F8')
    const request = await posted
    assert.ok(request.postDataBuffer().length >= 3200)
    assert.match(await page.textContent('#voice-status'), /正在本机转写/)
    await t.waitFor(() => assert.ok(worker.stdout.readableLength > 0), { timeout: 12000 })
    t.diagnostic('已确认收到非静音帧、发起 POST 并取得待丢弃的进程回包')
    await cancel()
    assert.equal(await closed.promise, false)
    const drained = once(worker.stdout, 'data')
    worker.stdout.resume()
    await drained
    await check()
    assert.equal(await page.inputValue('#instruction'), '保留人工修改')
    assert.equal(await page.textContent('#draft'), '')
    assert.ok(await page.isDisabled('#copy'))
  }
  await hold(real ? Math.max(5400, info.ms + 300) : 650)
  const text = await releaseAndCheckTurn(t, page, 2)
  await check()
  assert.equal(await page.evaluate(() => window.copies), 0)
  assert.deepEqual(errors, [])
  const exited = once(worker, 'close')
  server.close()
  server.closeAllConnections()
  const [code] = await exited
  assert.equal(code, 0)
  t.diagnostic('连续两次中止后服务已恢复，始终复用同一进程，关闭时正常退出')
  await reportQuality(t, text, info?.id)
})
