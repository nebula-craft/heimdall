import { test } from 'node:test'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { serve } from '../scripts/serve.mjs'

const venv = resolve('dist/asr/venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
const real = process.env.HEIMDALL_REAL_ASR === '1'
const python = existsSync(venv) ? venv : process.platform === 'win32' ? 'python' : 'python3'

test('6a/6c/6d · Chrome 编辑与失焦连续中止后，同一 Python 进程第三轮正常回填', {
  timeout: 90_000,
}, async t => {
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
  async function record(ms) {
    await nodes.last().hover()
    await page.keyboard.down('F8')
    await page.waitForSelector('#level:visible', { timeout: 5000 })
    await nodes.first().hover()
    await page.waitForTimeout(ms)
    await page.keyboard.up('F8')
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
    await record(650)
    await page.waitForSelector('#voice-status:text("正在本机转写")')
    await t.waitFor(() => assert.ok(worker.stdout.readableLength > 0), { timeout: 12000 })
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
  await record(real ? 5400 : 650)
  await page.waitForSelector('#copy:enabled', { timeout: 16000 })
  await check()
  assert.equal(await page.inputValue('#instruction'), '下移十二不对十六像素手机上别动')
  assert.deepEqual(await nodes.evaluateAll(items => items.map(b => b.offsetTop)), [24, 40])
  assert.equal(await page.textContent('#timing-count'), '1')
  assert.equal(await page.evaluate(() => window.copies), 0)
  assert.deepEqual(errors, [])
  t.diagnostic(real ? '真实模型与合成 WAV' : '真实 Python 管道与固定文本替身')
  t.diagnostic((await page.textContent('#timing-data')).split('\n').at(-1))
  const exited = once(worker, 'close')
  server.close()
  server.closeAllConnections()
  const [code] = await exited
  assert.equal(code, 0)
})
