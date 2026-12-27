import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { serve } from '../scripts/serve.mjs'

const transcript = '下移十二不对十六像素手机上别动'

test('按住说话与释放保护', async t => {
  const server = serve(0)
  t.after(() => server.close())
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
  t.after(() => browser.close())

  await t.test('服务限制来源、媒体类型和长度，不暴露模型和开发文件', async () => {
    const post = (from, type, count) => fetch(origin + '/api/voice', {
      method: 'POST', headers: { origin: from, 'content-type': type }, body: new Uint8Array(count),
    })
    const pcm = 'application/octet-stream'
    assert.equal((await post('https://example.org', pcm, 8)).status, 403)
    assert.equal((await post(origin, 'text/plain', 8)).status, 415)
    assert.equal((await post(origin, pcm, 3)).status, 400)
    assert.equal((await post(origin, pcm, 960002)).status, 413)
    assert.equal((await fetch(origin + '/dist/asr/model/model.int8.onnx')).status, 404)
    assert.equal((await fetch(origin + '/workers/audio/transcribe.py')).status, 404)
  })

  async function setup(t, options = {}) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 } })
    const errors = []
    const posts = []
    page.setDefaultTimeout(5000)
    t.after(async () => {
      await page.close()
      assert.deepEqual(errors, [])
    })
    page.on('pageerror', e => errors.push(e.message))
    await page.addInitScript(() => {
      window.copies = []
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: text => window.copies.push(text) } })
      window.tracks = []
      const media = navigator.mediaDevices
      const get = media.getUserMedia.bind(media)
      media.getUserMedia = async constraints => {
        const stream = await get(constraints)
        window.tracks.push(...stream.getTracks())
        return stream
      }
    })
    await page.route('**/api/voice', async route => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { available: !options.missing } })
      posts.push(route.request().postDataBuffer().length)
      if (options.wait) await options.wait
      await route.fulfill({ json: { text: transcript } })
    })
    await page.goto(origin)
    if (options.extension) await page.addScriptTag({ url: '/packages/extension/content.js' })
    const nodes = page.locator('article button')
    const stopped = async () => assert.ok(await page.evaluate(() => window.tracks.every(t => t.readyState === 'ended')))
    const arm = async () => {
      await page.click('#voice')
      await page.waitForSelector('#voice[aria-pressed=true]')
      await stopped()
    }
    const press = async () => {
      await nodes.last().hover()
      await page.keyboard.down('F8')
      await page.waitForSelector('#level:visible')
      assert.match(await page.textContent('#voice-status'), /正在收音/)
    }
    const finish = async () => {
      await page.keyboard.up('F8')
      await stopped()
      assert.ok(await page.isHidden('#level'))
      assert.deepEqual(await page.evaluate(() => window.copies), [])
    }
    return { page, nodes, arm, press, finish, stopped, posts }
  }

  await t.test('默认不访问麦克风，拒绝授权仍能用文字，伪造按键不能收音', async t => {
    const { page, posts } = await setup(t)
    await page.hover('article button')
    await page.keyboard.press('F8')
    assert.equal(await page.evaluate(() => window.tracks.length), 0)
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('', 'NotAllowedError'))
    })
    await page.click('#voice')
    assert.match(await page.textContent('#voice-status'), /未获麦克风权限/)
    await page.click('#sample')
    assert.match(await page.textContent('#diff'), /24 → 40/)
    assert.deepEqual(posts, [])
  })

  await t.test('扩展按下滑走、重复键、真实音轨和工作线程、模拟识别只回填一次', async t => {
    const { page, nodes, arm, press, finish, posts } = await setup(t, { extension: true })
    await page.fill('#instruction', '')
    await arm()
    await nodes.last().hover()
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8', bubbles: true })))
    assert.equal(await page.evaluate(() => window.tracks.length), 1)
    await press()
    await nodes.first().hover()
    await page.keyboard.down('F8')
    await page.waitForTimeout(1400)
    assert.equal(await page.evaluate(() => window.tracks.length), 2)
    assert.deepEqual(posts, [])
    await finish()
    await page.waitForSelector('#copy:enabled')
    assert.equal(posts.length, 1)
    assert.ok(posts[0] > 3200 && posts[0] <= 960000)
    assert.equal(await page.inputValue('#instruction'), transcript)
    assert.match(await page.textContent('#draft'), /post-02\.read/)
    assert.deepEqual(await nodes.evaluateAll(items => items.map(b => b.offsetTop)), [24, 40])
    await page.click('#rename')
    assert.doesNotMatch(await page.textContent('#voice-status'), /已转写/)
  })

  await t.test('缺少模型时只能测电平，不发送音频，也不把示例句当识别结果', async t => {
    const { page, arm, press, finish, posts } = await setup(t, { missing: true })
    await arm()
    await press()
    await finish()
    assert.match(await page.textContent('#voice-status'), /未转写/)
    assert.deepEqual(posts, [])
    assert.ok(await page.isDisabled('#copy'))
  })

  await t.test('授权迟到、失焦、Esc、切目标、设备断开、超时均释放音轨，不改写原文', async t => {
    const { page, nodes, arm, press, finish, stopped, posts } = await setup(t)
    await page.clock.install()
    await page.fill('#instruction', '保留我输入的文字')
    await arm()
    await page.evaluate(() => {
      const media = navigator.mediaDevices
      const original = media.getUserMedia
      media.getUserMedia = () => new Promise(resolve => {
        window.delayed = () => { media.getUserMedia = original; resolve(original({ audio: true })) }
      })
    })
    await nodes.last().hover()
    await page.keyboard.press('F8')
    await page.evaluate(() => window.delayed())
    await page.waitForFunction(() => window.tracks.length === 2 && window.tracks.at(-1).readyState === 'ended')
    for (const action of [
      () => page.evaluate(() => window.dispatchEvent(new Event('blur'))),
      () => page.keyboard.press('Escape'),
      () => nodes.first().click(),
      () => page.clock.fastForward(30_001),
      () => page.evaluate(() => window.tracks.at(-1).dispatchEvent(new Event('ended'))),
    ]) {
      await press()
      await action()
      await stopped()
      await finish()
      assert.ok(await page.isDisabled('#copy'))
    }
    assert.equal(await page.inputValue('#instruction'), '保留我输入的文字')
    assert.deepEqual(posts, [])
  })

  await t.test('拒收晚到的旧转写，保留用户新输入的草稿', async t => {
    const { promise, resolve } = Promise.withResolvers()
    const { page, arm, press, finish, posts } = await setup(t, { wait: promise })
    await arm()
    await press()
    await page.waitForTimeout(1400)
    await finish()
    await page.waitForSelector('#voice-status:text("正在本机转写")')
    await page.fill('#instruction', '上移八像素')
    await page.click('#preview')
    resolve()
    await page.waitForLoadState('networkidle')
    assert.equal(posts.length, 1)
    assert.match(await page.textContent('#diff'), /24 → 16/)
    assert.equal(await page.inputValue('#instruction'), '上移八像素')
  })
})
