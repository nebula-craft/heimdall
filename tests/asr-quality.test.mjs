// This optional suite needs the local model and synthetic WAV, never a microphone.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { plan } from '../dist/packages/core/change.js'

const target = { id: 'post-02.read', name: '文章 02', top: 24, label: '阅读全文' }
const reference = '下移十二不对十六像素手机上别动'
const expected = plan(target, reference)

test('Windows 0.2.1 报告中的四种误识均不能生成预览', () => {
  for (const phrase of [
    '下十二不对十六像素手机上别动', '下一十二不对十六像素手机上别动',
    '下移十二对十六像素手机上比', '下十二对十六像素手机上别动',
  ]) {
    assert.throws(() => plan(target, phrase))
  }
})

test('离线合成压力测试分开报告完全命中、短语缺失和错误预览', t => {
  const python = process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'
  const proc = spawnSync(fileURLToPath(new URL('../dist/asr/venv/' + python, import.meta.url)),
    ['workers/audio/evaluate.py', '--to-planner'], {
      cwd: new URL('../', import.meta.url), encoding: 'utf8', timeout: 90_000,
    })
  assert.equal(proc.status, 0, '请检查 workers/audio/README.md 中的虚拟环境、模型与合成样本。')
  const { sample, results } = JSON.parse(proc.stdout)
  assert.equal(Object.keys(results).length, 12)
  t.diagnostic('合成样本 PCM SHA-256 前 12 位 ' + sample)
  const totals = { full: { n: 0, exact: 0 }, cut: { n: 0, exact: 0 } }
  let wrong = 0
  for (const [name, text] of Object.entries(results)) {
    assert.equal(typeof text, 'string')
    let preview
    try { preview = plan(target, text) } catch { /* Rejection prevents a preview. */ }
    if (name === 'silence') {
      assert.ok(!text && !preview, '数字静音应返回空文本且无预览')
      continue
    }
    const group = name.startsWith('cut-') ? totals.cut : totals.full
    group.n++
    const exact = text === reference
    if (exact) group.exact++
    const safe = preview?.change.kind === 'offset' && preview.change.withdrawn === 12 &&
      preview.change.delta === 16 && preview.scope === expected.scope && preview.target.id === target.id
    if (preview && !safe) wrong++
    const missing = ['下移', '十二', '不对', '十六', '手机上别动'].filter(part => !text.includes(part))
    const outcome = !preview ? '拒绝' : safe ? '正确预览' : '错误预览'
    t.diagnostic(name + ' · ' + (exact ? '完全命中' : '不一致，缺 ' + (missing.join('/') || '无')) + ' · ' + outcome)
    if (exact) assert.ok(safe, name + ' 的正确转写应生成预期预览')
  }
  t.diagnostic(`完整时长 ${totals.full.exact}/${totals.full.n}，裁首对照 ${totals.cut.exact}/${totals.cut.n}，错误预览 ${wrong}`)
  assert.ok(results.baseline === reference, '未处理的合成原句必须完全命中')
  assert.equal(totals.full.n, 9)
  assert.equal(totals.cut.n, 2)
  assert.equal(wrong, 0)
})
