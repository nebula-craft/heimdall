import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright-core'
import { serve } from '../scripts/serve.mjs'

test('本地博客交互回归', async t => {
  const server = serve(0)
  t.after(() => server.close())
  await once(server, 'listening')
  const browser = await chromium.launch(process.env.CHROME_PATH ?
    { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(3000)
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
  await page.addInitScript(() => {
    // Keep the real OS clipboard untouched.
    window.copies = []
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText(text) { window.copies.push(text) }
    } })
  })
  const shots = async name => {
    if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/' + name + '.png', fullPage: true })
  }
  const size = width => page.setViewportSize({ width, height: 900 })
  const load = async width => {
    await size(width)
    await page.goto('http://127.0.0.1:' + server.address().port)
    await page.waitForSelector('[aria-pressed=true]')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  }
  const nodes = page.locator('article button')
  const distances = () => nodes.evaluateAll(items => items.map(b =>
    b.getBoundingClientRect().top - b.closest('article').getBoundingClientRect().top))
  const copy = page.locator('#copy')

  await t.test('桌面 24 → 40，只改一个实例，对比、撤销与显式复制', async () => {
    await load(1440)
    assert.deepEqual(await distances(), [24, 24])
    await page.click('#preview')
    assert.deepEqual(await distances(), [40, 24])
    await shots('desktop')
    await page.hover('#compare')
    await page.mouse.down()
    assert.deepEqual(await distances(), [24, 24])
    await page.mouse.up()
    assert.deepEqual(await distances(), [40, 24])
    assert.equal(await page.evaluate(() => window.copies.length), 0)
    await copy.click()
    assert.match(await page.evaluate(() => window.copies[0]), /文章 01/)
    await page.click('#undo')
    assert.deepEqual(await distances(), [24, 24])
    assert.ok(await copy.isDisabled())
  })

  await t.test('M01 按下后滑走，切换对象，重绘，重复标识', async () => {
    await load(1440)
    await nodes.last().locator('span').hover()
    await page.keyboard.down('F8')
    assert.match(await page.textContent('#probe'), /已按下/)
    await nodes.first().hover()
    await page.keyboard.up('F8')
    assert.match(await page.textContent('#probe'), /已松开/)
    await page.click('#preview')
    assert.deepEqual(await distances(), [24, 40])
    await nodes.first().click()
    assert.deepEqual(await distances(), [24, 24])
    assert.ok(await copy.isDisabled())
    await page.click('#preview')
    await nodes.first().evaluate(b => {
      const replacement = b.cloneNode(true)
      replacement.removeAttribute('style')
      b.replaceWith(replacement)
    })
    assert.ok(await copy.isDisabled())
    await nodes.first().click()
    await nodes.last().evaluate(b => b.dataset.instance = 'post-01.read')
    await page.click('#preview')
    assert.ok(await copy.isDisabled())
    assert.match(await page.textContent('#feedback'), /唯一/)
  })

  await t.test('扩展命中进入统一操作并只预览 post-02，失效事件清除预览', async () => {
    await load(1440)
    await page.addStyleTag({ url: 'http://127.0.0.1:' + server.address().port + '/packages/extension/content.css' })
    await page.addScriptTag({ url: 'http://127.0.0.1:' + server.address().port + '/packages/extension/content.js' })
    await nodes.last().locator('span').hover()
    await page.keyboard.down('F8')
    assert.deepEqual(await nodes.evaluateAll(items => items.map(b => b.getAttribute('aria-pressed'))), ['false', 'true'])
    assert.match(await page.textContent('#target'), /文章 02/)
    await nodes.first().hover()
    await page.keyboard.up('F8')
    await page.click('#preview')
    assert.deepEqual(await distances(), [24, 40])
    assert.match(await page.textContent('#draft'), /post-02\.read/)

    await page.evaluate(() => document.dispatchEvent(new CustomEvent('heimdall:m01-target', { detail: 'missing.instance' })))
    assert.deepEqual(await distances(), [24, 24])
    assert.ok(await copy.isDisabled())
    assert.match(await page.textContent('#feedback'), /重新选择/)
  })

  await t.test('扩展命中重复实例时清空当前选择，不采用传入的页面数据', async () => {
    await load(1440)
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('heimdall:m01-target', { detail: 'post-02.read' })))
    await page.click('#preview')
    assert.deepEqual(await distances(), [24, 40])
    await nodes.first().evaluate(node => node.dataset.instance = 'post-02.read')
    await page.evaluate(() => document.dispatchEvent(new CustomEvent('heimdall:m01-target', {
      detail: 'post-02.read',
    })))
    assert.deepEqual(await distances(), [24, 24])
    assert.ok(await copy.isDisabled())
    assert.match(await page.textContent('#feedback'), /重复/)
  })

  await t.test('改写指令和进入窄屏均撤销旧的桌面预览', async () => {
    await load(1440)
    await page.click('#preview')
    await page.fill('#instruction', '所有按钮下移16')
    assert.deepEqual(await distances(), [24, 24])
    await page.click('#preview')
    assert.ok(await copy.isDisabled())
    await page.click('#reset')
    await page.click('#preview')
    await size(768)
    await page.waitForSelector('#copy:disabled')
    assert.deepEqual(await distances(), [24, 24])
    await shots('tablet')
  })

  await t.test('窄屏保留位置，可改文案，剪贴板拒绝时提供手动复制', async () => {
    await load(390)
    await page.click('#preview')
    assert.deepEqual(await distances(), [24, 24])
    assert.ok(await copy.isDisabled())
    await nodes.last().click()
    await page.click('#rename')
    await page.click('#preview')
    assert.deepEqual(await nodes.allTextContents(), ['阅读全文', '继续阅读'])
    await shots('mobile')
    await page.evaluate(() => navigator.clipboard.writeText = () => Promise.reject())
    await copy.click()
    assert.ok(await page.isVisible('#draft'))
    assert.match(await page.textContent('#draft'), /post-02\.read/)
    await page.click('#undo')
    assert.deepEqual(await nodes.allTextContents(), ['阅读全文', '阅读全文'])
  })
  await t.test('M02 模拟丢失松键，超时只提示；外部更新文案不能被撤销覆盖', async () => {
    await page.clock.install()
    await load(1440)
    await nodes.first().hover()
    await page.keyboard.down('F8')
    await page.clock.fastForward(30001)
    assert.match(await page.textContent('#probe'), /未检测到松键/)
    await page.keyboard.up('F8')
    await page.click('#rename')
    await page.click('#preview')
    assert.equal(await nodes.first().textContent(), '继续阅读')
    assert.ok(await copy.isEnabled())
    await nodes.first().locator('span').evaluate(el => el.textContent = '外部变更')
    assert.ok(await copy.isDisabled())
    assert.equal(await nodes.first().textContent(), '外部变更')
    assert.equal(await page.evaluate(() => window.copies.length), 0)
  })
  assert.deepEqual(errors, [])
})
