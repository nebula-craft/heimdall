import { test } from 'node:test'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { serve } from '../scripts/serve.mjs'

const real = process.env.HEIMDALL_REAL_ASR === '1'
const sample = resolve('dist/asr/project.wav')
const expected = '播放器也做了吧放在右下角'

async function open(t, options = {}) {
  const browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
      ...(options.audio ? ['--use-file-for-fake-audio-capture=' + sample + '%noloop'] : [])],
  })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  t.after(() => assert.deepEqual(errors, []))
  await page.addInitScript(() => {
    window.copies = []
    Object.defineProperty(navigator, 'clipboard', { value: { writeText(text) { window.copies.push(text) } } })
  })
  if (options.file) {
    page.on('request', r => { if (r.url().startsWith('http')) errors.push('network request') })
    await page.goto(new URL('../dist/Heimdall-demo.html', import.meta.url).href)
  } else {
    const server = serve(0)
    t.after(() => server.close())
    await once(server, 'listening')
    await page.goto('http://127.0.0.1:' + server.address().port)
    await page.addScriptTag({ url: '/packages/extension/content.js' })
  }
  page.setDefaultTimeout(6000)
  return page
}

for (const file of real ? [] : [false, true]) {
  test((file ? '离线单文件' : '本机服务') + ' · 项目草稿只在确认后更新，作废旧按钮预览，撤销后恢复限制', async t => {
    const page = await open(t, { file })
    const click = id => page.click('#' + id)
    const draft = () => page.textContent('#project-draft')
    await click('sample')
    await click('open-project')
    if (file) assert.ok(await page.isHidden('#voice'))
    assert.match(await draft(), /暂缓/)
    await click('conflict-example')
    assert.match(await page.textContent('#project-status'), /冲突/)
    assert.ok(await page.isDisabled('#apply-project'))
    assert.ok(await page.isDisabled('#copy-project'))
    await click('resume-example')
    assert.match(await draft(), /暂缓/)
    await page.fill('#followup', '刚才那个算了')
    assert.ok(await page.isDisabled('#apply-project'))
    await click('review-project')
    assert.ok(await page.isDisabled('#apply-project'))
    await click('resume-example')
    await click('apply-project')
    assert.match(await draft(), /米白色[\s\S]*右下角[\s\S]*禁止引入/)
    assert.doesNotMatch(await draft(), /文章|按钮|桌面|黑色|暂缓|px/)
    assert.deepEqual(await page.evaluate(() => window.copies), [])
    await click('copy-project')
    assert.deepEqual(await page.evaluate(() => window.copies), [await draft()])
    if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/project.png' })
    await click('close-project')
    assert.ok(await page.isDisabled('#copy'))
    assert.equal(await page.textContent('#draft'), '')
    await click('preview')
    assert.match(await page.textContent('#draft'), /本次不改音乐播放器/)
    await page.setViewportSize({ width: 375, height: 760 })
    await click('open-project')
    await click('undo-project')
    assert.match(await draft(), /音乐播放器暂缓/)
    await click('conflict-example')
    if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/project-mobile.png' })
    assert.ok(await page.locator('#project-dialog').evaluate(el => el.scrollWidth <= el.clientWidth))
    await page.keyboard.press('Escape')
    await page.waitForSelector('#project-dialog', { state: 'hidden' })
    assert.match(await page.textContent('#protections'), /播放器继续暂缓/)
    assert.equal(await page.evaluate(() => window.copies.length), 1)
  })
}

test('项目语音 · 独立于实例，保留旧指令，必须另行确认' + (real ? '（真实模型）' : '（模拟文本）'), async t => {
  if (real) assert.ok(existsSync(sample), '请按语音说明生成 project.wav')
  const page = await open(t, { audio: real })
  if (!real) await page.route('**/api/voice', route => route.fulfill({
    json: route.request().method() === 'GET' ? { available: true } : { text: expected },
  }))
  const before = await page.inputValue('#instruction')
  await page.click('#open-project')
  await page.click('#voice')
  await page.waitForSelector('#voice[aria-pressed=true]', { timeout: 35000 })
  assert.match(await page.textContent('#voice-status'), /无需指向/)
  await page.keyboard.down('F8')
  await page.waitForSelector('#level:visible')
  await page.waitForTimeout(real ? 4100 : 650)
  await page.keyboard.up('F8')
  await page.waitForFunction(() => !document.querySelector('#voice-status').textContent.includes('正在本机转写'), null, { timeout: 16000 })
  assert.equal(await page.inputValue('#followup'), expected)
  assert.ok(await page.isEnabled('#apply-project'))
  assert.match(await page.textContent('#project-draft'), /暂缓/)
  assert.equal(await page.inputValue('#instruction'), before)
  assert.equal(await page.textContent('#draft'), '')
  await page.click('#apply-project')
  await page.click('#close-project')
  await page.waitForSelector('#button-voice #voice')
  assert.match(await page.textContent('#target'), /文章 01/)
  assert.match(await page.textContent('#protections'), /本次不改音乐播放器/)
  assert.deepEqual(await page.evaluate(() => window.copies), [])
})

if (!real) test('项目收音 Esc 只取消语音，旧复制回执不能覆盖新冲突，重复预览文案不丢目标', async t => {
  const page = await open(t)
  await page.route('**/api/voice', route => route.fulfill({ json: { available: true } }))
  await page.click('#rename')
  await page.click('#preview')
  await page.click('#preview')
  assert.match(await page.textContent('#draft'), /继续阅读/)
  await page.click('#open-project')
  await page.click('#voice')
  await page.waitForSelector('#voice[aria-pressed=true]')
  await page.fill('#followup', '保留项目补充')
  await page.keyboard.down('F8')
  await page.waitForSelector('#level:visible')
  await page.keyboard.press('Escape')
  await page.keyboard.up('F8')
  assert.ok(await page.isVisible('#project-dialog'))
  assert.ok(await page.isHidden('#level'))
  assert.equal(await page.inputValue('#followup'), '保留项目补充')
  await page.fill('#followup', ' ')
  await page.keyboard.press('F8')
  await page.waitForSelector('#copy-project:enabled')
  await page.evaluate(() => { navigator.clipboard.writeText = () => new Promise(r => { window.finishCopy = r }) })
  await page.click('#copy-project')
  await page.click('#conflict-example')
  await page.evaluate(() => window.finishCopy())
  assert.match(await page.textContent('#project-status'), /冲突/)
  assert.ok(await page.isDisabled('#copy-project'))
  await page.keyboard.down('F8')
  await page.waitForSelector('#level:visible')
  await page.click('#close-project')
  await page.keyboard.up('F8')
  assert.ok(await page.isHidden('#level'))
  assert.ok(await page.isHidden('#project-dialog'))
})

for (const file of real ? [] : [false, true]) {
  const mode = file ? '离线' : '服务'
  test(mode + ' · 双视口渲染核对实际间距、微调、改字和还原，F8 不穿透弹窗', async t => {
    const page = await open(t, { file })
    const click = id => page.click('#' + id)
    const inspect = async () => {
      await click('inspect')
      await page.waitForSelector('#inspect-toggle:enabled')
    }
    const buttons = area => page.frameLocator('#' + area + ' iframe').locator('article button')
    const positions = area => buttons(area).evaluateAll(rows => rows.map(row => row.offsetTop))
    await page.locator('article button').last().click()
    await click('sample')
    await click('nudge-down')
    await inspect()
    await page.keyboard.press('F8')
    assert.deepEqual(await positions('wide'), [24, 41])
    assert.deepEqual(await positions('narrow'), [24, 24])
    for (const [id, width] of [['wide', 960], ['narrow', 390]]) {
      assert.equal(await buttons(id).first().evaluate(() => innerWidth), width)
    }
    await click('inspect-toggle')
    assert.deepEqual(await positions('wide'), [24, 24])
    await click('inspect-toggle')
    assert.deepEqual(await positions('wide'), [24, 41])
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('iframe').count(), 0)
    assert.match(await page.textContent('#draft'), /post-02\.read[\s\S]*24 → 41/)
    assert.deepEqual(await page.evaluate(() => window.copies), [])
    await click('rename')
    await click('preview')
    await inspect()
    for (const area of ['wide', 'narrow']) {
      assert.deepEqual(await buttons(area).allTextContents(), ['阅读全文', '继续阅读'])
    }
    await click('inspect-close')
    await click('undo')
    assert.ok(await page.isHidden('#inspect'))
    await click('sample')
    await inspect()
    await page.setViewportSize({ width: 390, height: 760 })
    await page.waitForSelector('#inspection', { state: 'hidden' })
    assert.ok(await page.isDisabled('#copy'))
  })

  test(mode + ' · 多轮补充保持颜色和播放器独立，冲突清空、复制回执和逐次撤销', async t => {
    const page = await open(t, { file })
    const click = id => page.click('#' + id)
    await click('open-project')
    const draft = () => page.textContent('#project-draft')
    const color = () => page.getAttribute('.paper', 'data-color')
    for (const id of ['resume-example', 'background-example', 'resume-example', 'defer-example']) {
      await click(id)
      if (id === 'background-example') assert.notEqual(await color(), '浅蓝色')
      await click('apply-project')
    }
    assert.equal(await color(), '浅蓝色')
    assert.match(await draft(), /浅蓝色[\s\S]*暂缓[\s\S]*禁止引入/)
    await click('undo-project')
    assert.match(await draft(), /浅蓝色[\s\S]*左下角/)
    await click('conflict-example')
    assert.ok(await page.isDisabled('#copy-project'))
    await click('clear-followup')
    const approved = await draft()
    await click('copy-project')
    assert.match(await page.textContent('#project-status'), /已复制项目草稿。尚未发送/)
    await click('undo-project')
    assert.match(await draft(), /浅蓝色[\s\S]*右下角/)
    await click('undo-project')
    assert.match(await draft(), /米白色[\s\S]*右下角/)
    assert.equal(await color(), '米白色')
    await click('close-project')
    assert.deepEqual(await page.evaluate(() => window.copies), [approved])
    await click('sample')
    assert.match(await page.textContent('#draft'), /米白色.*本次不改音乐播放器/)
    await click('reset')
    assert.equal(await color(), '米白色')
  })
}

if (!real) test('原页或对照视口位置被改变时不确认、不产生复制回执', async t => {
  const page = await open(t, { file: true })
  await page.click('#sample')
  const other = page.locator('article button').last()
  await other.evaluate(el => el.style.top = '33px')
  await page.click('#copy')
  assert.match(await page.textContent('#feedback'), /停止复制/)
  await other.evaluate(el => el.style.removeProperty('top'))
  await page.click('#sample')
  await page.evaluate(() => {
    document.head.querySelector('style').textContent += '@media(max-width:395px){article button{top:37px}}'
  })
  await page.click('#inspect')
  await page.waitForSelector('#inspect-result.error')
  await page.click('#inspect-close')
  assert.ok(await page.isDisabled('#copy'))
  assert.deepEqual(await page.evaluate(() => window.copies), [])
})
