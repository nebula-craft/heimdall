import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDraftProbe } from '../dist/packages/core/draft.js'
import { createOperation, previewOperation } from '../dist/packages/core/operation.js'

function setup(text = '保留这行\n ') {
  const state = {
    projectId: 'blog', sessionId: 'demo', agentId: 'main', turn: 7, text, revision: 3,
    anchor: text.length, focus: 0, selectionRevision: 4, writable: true,
  }
  const op = createOperation('op', { id: 'post-02.read', name: '文章 02', top: 24, label: '阅读全文' }, '下移16', 1)
  const calls = []
  const host = {
    read: () => state,
    async appendIfCurrent({ expected, requestId, append }) {
      calls.push(requestId)
      assert.deepEqual(state, expected)
      state.text += append
      state.revision++
      return { requestId, after: { ...state } }
    },
  }
  const probe = createDraftProbe(host, () => op, 25)
  assert.equal(probe.capture(), true)
  Object.assign(op, previewOperation(op, 1))
  return { probe, state, host, op, calls }
}

test('空稿与非空稿都只追加一次，双击与重复预览不能重写，写入不等于发送', async () => {
  for (const text of ['', '保留这行\n ', '   ']) {
    const { probe, state, op, calls } = setup(text)
    const p = probe.preview()
    assert.equal(p.merged, (text ? text + '\n\n' : '') + op.plan.draft)
    assert.equal(calls.length, 0)
    const first = probe.confirm(p)
    assert.equal(probe.confirm(p), first)
    assert.equal(await first, 'written')
    assert.equal(await probe.confirm(p), 'written')
    assert.equal(state.text, p.merged)
    assert.equal(op.phase, 'previewed')
    assert.equal(probe.capture(), true)
    assert.equal(probe.preview(), undefined)
    assert.deepEqual(calls, [p.requestId])
  }
})

test('合并预览不可替换，取消或更新预览后保留原文和反向选区', async () => {
  const { probe, state, calls } = setup()
  const before = { ...state }
  const old = probe.preview()
  assert.throws(() => { old.expected.text = '覆盖' }, TypeError)
  assert.throws(() => { old.append = '覆盖' }, TypeError)
  const next = probe.preview()
  assert.equal(await probe.confirm(old), 'stale')
  assert.equal(await probe.confirm({ ...next }), 'stale')
  probe.cancel()
  assert.equal(await probe.confirm(next), 'stale')
  assert.deepEqual(state, before)
  assert.equal(calls.length, 0)
})

test('录音开始后改稿、失去目标或无法可靠读写时只保留复制路径', () => {
  const { state, probe, host, calls } = setup()
  state.revision++
  assert.equal(probe.preview(), undefined)
  for (const patch of [{ writable: false }, { sessionId: '' }, { focus: 999 }, { selectionRevision: undefined }]) {
    host.read = () => ({ ...state, ...patch })
    assert.equal(probe.capture(), false)
  }
  host.read = () => { throw new Error() }
  assert.equal(probe.capture(), false)
  host.read = () => state
  delete host.appendIfCurrent
  assert.equal(probe.capture(), false)
  assert.equal(calls.length, 0)
})

test('项目、会话、助手、轮次、原文、选区、版本和可写状态逐项复核', async () => {
  const changes = {
    projectId: 'other', sessionId: 'other', agentId: 'child', turn: 8,
    text: '刚输入的内容', revision: 4, anchor: 1, focus: 2, selectionRevision: 5, writable: false,
  }
  for (const [key, value] of Object.entries(changes)) {
    const { probe, state, calls } = setup()
    const p = probe.preview()
    state[key] = value
    assert.equal(await probe.confirm(p), 'stale', key)
    assert.equal(state[key], value)
    assert.equal(calls.length, 0, key)
  }
})

test('确认前操作、页面、目标、输入或完整渲染内容变化，拒绝旧快照', async () => {
  for (const change of [
    op => { op.id = 'new' }, op => { op.target.id = 'post-01.read' }, op => { op.pageRevision++ },
    op => { op.revision++ }, op => { op.instruction = '上移8' }, op => { op.plan.draft += '改写' },
    op => { op.phase = 'working' },
  ]) {
    const { probe, op, calls } = setup()
    const p = probe.preview()
    const result = probe.confirm(p)
    change(op)
    assert.equal(await result, 'stale')
    assert.equal(calls.length, 0)
  }
})

test('调用后回执丢失、错误、超时或内容不符，均不重试', async () => {
  for (const respond of [
    () => undefined,
    () => { throw new Error() },
    () => new Promise(() => {}),
    r => ({ ...r, requestId: 'other' }),
    r => ({ ...r, after: { ...r.after, sessionId: 'other' } }),
    r => ({ ...r, after: { ...r.after, text: '不匹配' } }),
    r => ({ ...r, after: { ...r.after, revision: 3 } }),
  ]) {
    const { probe, host, calls } = setup()
    const p = probe.preview()
    const append = host.appendIfCurrent
    host.appendIfCurrent = async request => respond(await append(request))
    assert.equal(await probe.confirm(p), 'unknown')
    assert.equal(await probe.confirm(p), 'unknown')
    assert.equal(probe.capture(), false)
    assert.deepEqual(calls, [p.requestId])
  }
})
