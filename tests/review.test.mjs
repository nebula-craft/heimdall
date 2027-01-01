import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { review } from '../scripts/review.mjs'

const voice = () => ({
  schema: 2,
  timings: ['original', 'expanded', 'expanded', 'original', 'original', 'expanded'].map(expected => ({
    key: 'F8', expected, outcome: 'filled', generation: 1, readyMs: 120, micMs: 90, releaseMs: 200, audioMs: 4000,
    article: '02', exact: expected === 'original', expandedExact: expected === 'expanded',
    preview: true, decision: 'preview', withdrawnPx: 12, deltaPx: 16, topsPx: [24, 40],
  })),
})
function run(stage, holds) {
  const events = holds.flatMap(([down, up]) => [{ edge: 'down', atMs: down }, { edge: 'up', atMs: up }])
  return {
    stage, expected: holds.length, elapsedMs: 15000, down: holds.length, up: holds.length, repeats: 0,
    events, errors: [], holdsMs: holds.map(([down, up]) => up - down),
  }
}
const reconnect = () => ({
  ...run('reconnect', [[100, 2200], [9600, 9900]]), repeats: 5,
  phases: ['held', 'unplugged', 'replug', 'probe'].map((name, i) => ({
    name, atMs: [0, 2100, 4100, 9100][i], repeats: i ? 0 : 5,
    firstRepeatMs: i ? null : 600, lastRepeatMs: i ? null : 1700,
  })),
})
const pico = () => ({
  schema: 2, source: 'browser-f13',
  runs: [run('short', Array.from({ length: 10 }, (_, i) => [i * 1200, i * 1200 + 200])), reconnect(), reconnect()],
})

test('按题目统计，替换读法、取消和拒绝都占一轮，几何独立于命中', () => {
  const data = voice()
  const { deltaPx, withdrawnPx, topsPx, ...base } = data.timings[1]
  Object.assign(data.timings[0], { exact: false, expandedExact: true })
  data.timings[1] = { ...base, expandedExact: false, preview: false, decision: 'rejected' }
  data.timings[1].releaseMs = 221
  data.timings[2] = { ...data.timings[1], outcome: 'cancelled', decision: 'unfilled',
    generation: undefined, micMs: null, readyMs: null, releaseMs: null, audioMs: 0 }
  const { complete, lines } = review(data)
  assert.ok(complete)
  assert.match(lines.join(), /短句 · 逐字命中 2\/3 · 正确位移预览 3\/3/)
  assert.match(lines.join(), /长句 · 逐字命中 1\/3 · 正确位移预览 1\/3.*拒绝 1 · 未回填 1（含取消 1）/)
  assert.match(lines.join(), /长句.*中位数 120\/210.5 ms/)
})

test('缺轮、偏移、缺失撤回量、错目标与错误按键提示复核，非对照组和旧版拒收', () => {
  const data = voice()
  data.timings.length = 1
  assert.equal(review(data).complete, false)
  assert.match(review(data).lines.join(), /长句 · 未测/)
  for (const change of [{ deltaPx: 15 }, { topsPx: [24, 39] }, { article: '01' }, { key: 'F13' }, { withdrawnPx: undefined }]) {
    const group = voice()
    Object.assign(group.timings[5], change)
    assert.equal(review(group).complete, false)
  }
  for (const change of [{ expected: 'expanded' }, { expected: undefined }, { expandedExact: true }, { preview: false }, { readyMs: -1 }]) {
    const group = voice()
    Object.assign(group.timings[0], change)
    assert.throws(() => review(group))
  }
  assert.throws(() => review({ ...data, schema: 1 }))
  assert.throws(() => review({ ...pico(), schema: 1 }))
})

test('02 和两个 06 均齐全才完成，重连观察时间、连发与配对须相符', () => {
  assert.ok(review(pico()).complete)
  for (const edit of [
    runs => runs.pop(), runs => runs.reverse(), runs => runs.push(reconnect()),
    runs => runs[0].holdsMs[0]++, runs => runs[0].events[0].edge = 'up',
    runs => runs[1].phases.pop(), runs => runs[1].phases[1].atMs++,
    runs => runs[1].phases[3].atMs--, runs => runs[1].repeats++,
    runs => runs[1].phases[0].lastRepeatMs = 2300,
    runs => runs[1].errors.push('页面失焦，本组需重测'),
    runs => runs[1].events[1].atMs = 4200,
    runs => runs[2].events[2].atMs = 8300,
    runs => runs[2].events[3].atMs = 10600,
  ]) {
    const data = pico()
    edit(data.runs)
    assert.equal(review(data).complete, false, edit.toString())
  }
  const data = pico()
  const row = data.runs[1]
  Object.assign(row.phases[2], { firstRepeatMs: 5400, lastRepeatMs: 5700, repeats: 2 })
  Object.assign(row, { heldAcrossReconnect: true, crossBoundaryMs: 6100, repeats: 7, holdsMs: [300] })
  row.events[1].atMs = 6200
  const result = review(data)
  assert.equal(result.complete, false)
  assert.match(result.lines.join(), /配对 1\/2.*5\/0\/2\/0.*跨重连松开不计入配对.*拔线或重连期间连发/)
})

test('命令行区分完整、异常和格式错误，不输出未知内容、身份或路径', t => {
  const dir = mkdtempSync(join(tmpdir(), 'test-private-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = fileURLToPath(new URL('../scripts/review.mjs', import.meta.url))
  function check(status, ...docs) {
    const files = docs.map((data, index) => {
      const name = join(dir, 'private-' + index + '.json')
      writeFileSync(name, '\ufeff' + (typeof data === 'string' ? data : JSON.stringify(data)))
      return name
    })
    const result = spawnSync(process.execPath, [path, ...files], { encoding: 'utf8' })
    assert.equal(result.status, status)
    assert.doesNotMatch(result.stdout + result.stderr, /private|原话秘密|本地路径/)
  }
  check(0, voice(), pico())
  const data = pico()
  data.runs[2].errors.push('原话秘密')
  check(1, data)
  check(2, voice(), voice())
  check(2, { ...voice(), transcript: '原话秘密' })
  check(2, '本地路径')
})
