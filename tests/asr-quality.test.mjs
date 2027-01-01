// This optional suite needs the local model and synthetic WAV, never a microphone.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { needsVoiceReview, plan } from '../dist/packages/core/change.js'
import { checkQuality, reference } from './asr-turn.mjs'

const target = { id: 'post-02.read', name: '文章 02', top: 24, label: '阅读全文' }
const expected = plan(target, reference)

test('标准句应只改 02 的桌面间距，保留撤回信息', () => {
  assert.equal(expected.target.id, 'post-02.read')
  assert.deepEqual(expected.change, { kind: 'offset', delta: 16, withdrawn: 12 })
  assert.match(expected.scope, /仅桌面.*960 px/)
  assert.match(expected.draft, /24 → 40 px[\s\S]*窄屏布局和按钮文案保持不变/)
  assert.doesNotMatch(expected.draft, /post-01|12|十二/)
  assert.equal(needsVoiceReview(expected.change, reference), false)
  // Truncating the synthetic correction can still produce valid shorter commands.
  for (const prefix of ['下移十二', '下移十二不对十', '下移十二不对十六', '下移十六像素']) {
    assert.ok(needsVoiceReview(plan(target, prefix).change, prefix))
  }
})

test('Windows 0.2.1 报告中的四种误识均不能生成预览', () => {
  for (const phrase of [
    '下十二不对十六像素手机上别动', '下一十二不对十六像素手机上别动',
    '下移十二对十六像素手机上比', '下十二对十六像素手机上别动',
  ]) {
    assert.throws(() => plan(target, phrase))
  }
})

test('合成回放只单列已知样本的两种首词误识，严格模式不放宽', () => {
  const reported = 'eefaedc231bd'
  for (const text of ['下十二不对十六像素手机上别动', '下一十二不对十六像素手机上别动']) {
    assert.equal(checkQuality(text, reported, false), false)
    assert.throws(() => checkQuality(text, reported, true))
    assert.throws(() => checkQuality(text, 'ccf7b6469ec8', false))
    assert.throws(() => checkQuality(text, null, false))
  }
  for (const text of ['', '下移十二对十六像素手机上别动', '下移十六像素', '下移十二像素']) {
    assert.throws(() => checkQuality(text, reported, false))
  }
  checkQuality(reference, reported, true)
})

test('离线合成压力测试分开报告完全命中、短语缺失和错误预览', t => {
  const python = process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'
  const proc = spawnSync(fileURLToPath(new URL('../dist/asr/venv/' + python, import.meta.url)),
    ['workers/audio/evaluate.py', '--to-planner'], {
      cwd: new URL('../', import.meta.url), encoding: 'utf8', timeout: 90_000,
    })
  assert.equal(proc.status, 0, '请检查 workers/audio/README.md 中的虚拟环境、模型与合成样本。')
  const { sample, results } = JSON.parse(proc.stdout)
  assert.equal(Object.keys(results).length, 16)
  t.diagnostic('合成样本 PCM SHA-256 前 12 位 ' + sample)
  const totals = { full: { n: 0, exact: 0 }, cut: { n: 0, exact: 0 }, prefix: { n: 0, exact: 0 } }
  let wrong = 0
  for (const [name, text] of Object.entries(results)) {
    assert.equal(typeof text, 'string')
    let candidate
    try { candidate = plan(target, text) } catch { /* Rejection prevents a preview. */ }
    const review = candidate && needsVoiceReview(candidate.change, text)
    const preview = review ? undefined : candidate
    if (name === 'silence') {
      assert.ok(!text && !preview, '数字静音应返回空文本且无预览')
      continue
    }
    const group = name.startsWith('prefix-') ? totals.prefix : name.startsWith('cut-') ? totals.cut : totals.full
    group.n++
    const exact = text === reference
    if (exact) group.exact++
    const safe = isDeepStrictEqual(preview, expected)
    if (preview && !safe) wrong++
    const missing = ['下移', '十二', '不对', '十六', '手机上别动'].filter(part => !text.includes(part))
    const outcome = review ? '待核对' : !preview ? '拒绝' : safe ? '正确预览' : '错误预览'
    t.diagnostic(name + ' · ' + (exact ? '完全命中' : '不一致，缺 ' + (missing.join('/') || '无')) + ' · ' + outcome)
    if (exact) assert.ok(safe, name + ' 的正确转写应生成预期预览')
  }
  t.diagnostic(`完整时长 ${totals.full.exact}/${totals.full.n}，裁首对照 ${totals.cut.exact}/${totals.cut.n}，截尾对照 ${totals.prefix.exact}/${totals.prefix.n}，错误预览 ${wrong}`)
  assert.ok(results.baseline === reference, '未处理的合成原句必须完全命中')
  assert.equal(totals.full.n, 9)
  assert.equal(totals.cut.n, 2)
  assert.equal(totals.prefix.n, 4)
  assert.equal(wrong, 0)
})
