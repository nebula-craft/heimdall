import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { plan, parse } from '../dist/packages/core/change.js'
import {
  approveOperation,
  createOperation,
  editOperation,
  markOperationCopied,
  previewOperation,
} from '../dist/packages/core/operation.js'

const cases = JSON.parse(readFileSync(new URL('../docs/acceptance-cases.json', import.meta.url)))
const first = { id: 'post-01.read', name: '文章 01', top: 24, label: '阅读全文' }

test('改口只保留最终位移，草稿保留原有约束和对象', () => {
  const p = plan(first, '把这个往下移 12……不对，16 像素。手机上别动。')
  assert.deepEqual(p.change, { kind: 'offset', delta: 16, withdrawn: 12 })
  assert.match(p.draft, /24 → 40 px/)
  assert.doesNotMatch(p.draft, /12/)
  assert.match(p.draft, /post-01\.read/)
  assert.match(p.draft, /窄屏布局和按钮文案保持不变/)
  assert.match(p.draft, /播放器继续暂缓/)
  assert.match(p.draft, /禁止新增第三方 UI 框架/)
})

test('I08 引号内的否定是文案', () => {
  const example = cases.intentCases.find(c => c.id === 'I08')
  assert.deepEqual(parse(example.input.text), { kind: 'label', value: example.expect.buttonText })
})

test('位移边界取实际起点，未知范围和含糊输入拒绝预览', () => {
  assert.match(plan(first, '上移16px').diff, /→ 8 px/)
  assert.match(plan(first, '下移32像素').diff, /→ 56 px/)
  for (const input of ['', '上移17', '下移33', '不要下移16', '所有按钮下移16', '下移12或16', '下移12，手机也动', '文案改成“阅读全文”', '下移12。引入第三方 UI 框架', '改成“”']) {
    assert.throws(() => plan(first, input), Error, input)
  }
})

test('统一操作模型递增修订并拒绝过期页面预览', () => {
  const operation = createOperation('op-1', first, '下移 16px', 3)
  assert.deepEqual([operation.id, operation.revision, operation.phase], ['op-1', 0, 'working'])

  const previewed = previewOperation(operation, 3)
  assert.equal(previewed.phase, 'previewed')
  assert.match(previewed.plan.draft, /post-01\.read/)
  assert.throws(() => approveOperation(previewed, 4), /页面已变化/)

  const edited = editOperation(previewed, { instruction: '下移 12px', pageRevision: 3 })
  assert.equal(edited.revision, 1)
  assert.equal(edited.phase, 'working')
  assert.equal(edited.plan, undefined)
  assert.throws(() => markOperationCopied(edited, 3), /确认当前预览/)

  const current = previewOperation(edited, 3)
  const approved = approveOperation(current, 3)
  const copied = markOperationCopied(approved, 3)
  assert.deepEqual([approved.phase, copied.phase], ['approved', 'copied'])
})

test('中文转写只转换完整位移数词，不丢改口和范围，也不改引号内文案', () => {
  const p = plan(first, '下移十二不对十六像素手机上别动')
  assert.deepEqual(p.change, { kind: 'offset', delta: 16, withdrawn: 12 })
  assert.match(p.draft, /24 → 40 px/)
  assert.doesNotMatch(p.draft, /十二|12/)
  assert.deepEqual(parse('把这个往上移十像素'), { kind: 'offset', delta: -10 })
  assert.equal(parse('下移二十一').delta, 21)
  assert.equal(parse('改成“十六”').value, '十六')
  for (const input of ['下移一六', '下移十6', '下移二十十', '别下移十六', '下移十二十六像素', '下移十六手机也动', '全部下移十六']) {
    assert.throws(() => plan(first, input), Error, input)
  }
})
