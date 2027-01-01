import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createBrief, propose, applyProposal, undoBrief, projectDraft, buttonRules } from '../dist/packages/core/brief.js'
import { parse } from '../dist/packages/core/change.js'

const { fixtures, intentCases } = JSON.parse(readFileSync(new URL('../docs/acceptance-cases.json', import.meta.url)))
const initial = createBrief(fixtures.blogV1.segments)
const resolveFixture = ref => ref.split('.').reduce((value, key) => value[key], fixtures)
for (const { id, input, expect } of intentCases) {
  test(id + ' · ' + (input.text || input.final || input.after || input.segmentRef || input.segmentsRef), () => {
    const baseline = input.deliveredRef ? createBrief(resolveFixture(input.deliveredRef).segments) : initial
    if (id === 'I01') {
      const brief = createBrief(resolveFixture(input.segmentsRef))
      const aliases = { original: 'black', background: 'beige' }
      assert.deepEqual(brief.items.map(i => ({
        ...i, id: aliases[i.id] ?? i.id, ...(i.supersedes ? { supersedes: aliases[i.supersedes] } : {}),
      })), resolveFixture(expect.itemsRef))
      for (const text of expect.excludedFromPrompt) assert.ok(!projectDraft(brief).includes(text))
      return
    }
    if (id === 'I08') {
      assert.deepEqual(parse(input.text), { kind: 'label', value: expect.buttonText })
      return
    }
    const text = input.segmentRef ? resolveFixture(input.segmentRef).text : input.final ?? input.text
    const proposal = propose(baseline, text, input.partial)
    if (id === 'I02' || id === 'I07') {
      const next = applyProposal(baseline, proposal, text)
      if (input.after === 'undo') {
        const undone = undoBrief(next)
        assert.deepEqual(undone.items, baseline.items)
        assert.deepEqual(undone.segments, baseline.segments)
        assert.equal(projectDraft(undone), projectDraft(baseline))
        assert.ok(undone.version > next.version)
        return
      }
      const players = next.items.filter(i => i.key === 'component.player')
      assert.equal(players.length, expect.playerCount)
      assert.equal(players[0].position, expect.position)
      assert.equal(players[0].state, 'active')
      assert.deepEqual(players.map(i => i.id), expect.resumed)
      assert.deepEqual(next.items.filter(i => i.state === 'constraint').map(i => i.id), expect.constraints)
      for (const other of next.items.filter(i => i.id !== 'player')) assert.ok(baseline.items.includes(other))
      assert.match(projectDraft(next), /米白色[\s\S]*右下角[\s\S]*禁止引入/)
      assert.doesNotMatch(projectDraft(next), /黑色|桌面|px|post-|文章|暂缓/)
      assert.doesNotMatch(buttonRules(next).join(''), /右下角|继续暂缓/)
      return
    }
    if (expect.pending) assert.equal(proposal.kind, 'pending')
    if (expect.conflictsWith) assert.deepEqual([proposal.conflictsWith], expect.conflictsWith)
    if (expect.requiresResolution) assert.ok(['conflict', 'ambiguous'].includes(proposal.kind))
    if (id === 'I06') assert.match(proposal.summary, /否定词/)
    assert.throws(() => applyProposal(baseline, proposal, text))
    assert.deepEqual(baseline.items, initial.items)
  })
}

test('不接受不完整开场、含否定和扩大范围的补充，不重放旧确认，历史仅留 20 步', () => {
  assert.throws(() => createBrief(fixtures.blogV1.segments.slice(0, 3)))
  for (const text of ['播放器先不要恢复，放在右下角', '播放器也做了吧，放在右下角，手机也变', '播放器也做了吧，放在右下角？']) {
    assert.notEqual(propose(initial, text).kind, 'change')
  }
  const raw = fixtures.resume.text
  const proposal = propose(initial, raw)
  assert.throws(() => applyProposal(initial, proposal, '改写'))
  let current = applyProposal(initial, proposal, raw)
  assert.equal(propose(current, raw).kind, 'unchanged')
  assert.throws(() => applyProposal(undoBrief(current), proposal, raw))
  for (let i = 0; i < 22; i++) {
    const text = i % 2 ? raw : '播放器恢复，放在左下角'
    current = applyProposal(current, propose(current, text), text)
  }
  assert.equal(current.history.length, 20)
  assert.equal(current.segments.length, 5)
  assert.equal(initial.items.find(i => i.id === 'player').state, 'deferred')
})

test('提供中间文本时，播放器要求中的否定消失也会阻止更新', () => {
  const proposal = propose(initial, '播放器加回来放在右下角', ['播放器不要加回来放在右下角'])
  assert.equal(proposal.kind, 'ambiguous')
  assert.match(proposal.summary, /否定词/)
})

function confirm(brief, text) {
  const proposal = propose(brief, text)
  assert.equal(proposal.kind, 'change', text)
  const next = applyProposal(brief, proposal, text)
  assert.equal(next.version, brief.version + 1)
  assert.equal(new Set(next.segments.map(s => s.id)).size, next.segments.length)
  for (const i of next.items) assert.ok(next.segments.some(s => s.id === i.segmentId), i.id)
  assert.equal(next.items.find(i => i.id === 'noUi'), brief.items.find(i => i.id === 'noUi'))
  assert.match(projectDraft(next), /禁止引入第三方 UI 框架。$/)
  return next
}

test('跨轮改口、移动、暂缓与恢复只更新一项，逐步撤销还原原话和草稿', () => {
  const resume = confirm(initial, '播放器也做了吧，放在右下角')
  const paint = confirm(resume, '背景改成黑色，不对，改成浅蓝色')
  assert.equal(paint.items.find(i => i.state === 'withdrawn').value, '黑色')
  assert.equal(paint.items.find(i => i.id === 'player'), resume.items.find(i => i.id === 'player'))
  assert.match(projectDraft(paint), /背景用浅蓝色[\s\S]*右下角/)
  assert.doesNotMatch(projectDraft(paint), /黑色|米白色|暂缓/)
  const move = confirm(paint, '播放器移到左下角')
  assert.match(projectDraft(move), /背景用浅蓝色[\s\S]*左下角/)
  assert.doesNotMatch(projectDraft(move), /右下角/)
  const defer = confirm(move, '播放器先别做')
  assert.match(projectDraft(defer), /背景用浅蓝色[\s\S]*播放器暂缓/)
  assert.doesNotMatch(projectDraft(defer), /下角/)
  assert.equal(propose(defer, '音乐播放器暂缓').kind, 'unchanged')
  assert.match(buttonRules(defer).join(''), /背景保持浅蓝色，音乐播放器继续暂缓/)
  const again = confirm(defer, '播放器恢复，放在右下角')
  assert.deepEqual(again.items.filter(i => i.key === 'component.player').map(i => i.id), ['player'])
  assert.equal(projectDraft(again), projectDraft(paint))
  let current = again
  for (const before of [defer, move, paint, resume, initial]) {
    const undone = undoBrief(current)
    assert.equal(undone.version, current.version + 1)
    assert.deepEqual(undone.items, before.items)
    assert.deepEqual(undone.segments, before.segments)
    assert.equal(projectDraft(undone), projectDraft(before))
    current = undone
  }
  assert.equal(undoBrief(current), current)
})

test('不同条目的来源独立保留，重复改色不会让旧颜色进入草稿，开场编号不冲突', () => {
  const baseline = createBrief(initial.segments.map((s, index) => index === 0 ? { ...s, id: 'v2' } : s))
  const first = confirm(baseline, '背景用黑色嗯不对改成白色')
  assert.equal(propose(first, '背景用白色').kind, 'unchanged')
  const second = confirm(first, '播放器恢复放在左下角')
  const third = confirm(second, '把页面背景色换成浅灰色。')
  const source = id => third.segments.find(s => s.id === third.items.find(i => i.id === id).segmentId).text
  assert.equal(source('original'), '背景用黑色嗯不对改成白色')
  assert.equal(source('background'), '把页面背景色换成浅灰色。')
  assert.equal(source('player'), '播放器恢复放在左下角')
  assert.match(projectDraft(third), /背景用浅灰色[\s\S]*左下角/)
  assert.doesNotMatch(projectDraft(third), /白色|黑色/)
  const final = confirm(third, '背景改为黑色')
  assert.match(projectDraft(final), /背景用黑色[\s\S]*左下角/)
  assert.equal(final.items.find(i => i.state === 'withdrawn').value, '浅灰色')
  assert.ok(final.segments.length <= 7)
})

test('不隐式解除暂缓，不截取半句、否定和超范围要求，过期颜色确认作废', () => {
  assert.equal(propose(initial, '播放器移到右下角').kind, 'pending')
  for (const text of [
    '背景改成白色，不对', '背景改成白色，不对，改成白色', '背景换成白色还是黑色',
    '不要把页面背景改成黑色', '背景改成白色，播放器先别做', '背景改成白色？改为黑色',
    '背景改成白色，再用一个第三方UI框架', '播放器不要先别做', '播放器先不做了吧？',
    '播放器放在左下角', '播放器恢复', '播放器移到右上角', '播放器暂缓，框架限制取消',
  ]) {
    const proposal = propose(initial, text)
    assert.notEqual(proposal.kind, 'change', text)
    assert.throws(() => applyProposal(initial, proposal, text))
  }
  const raw = '背景改成黑色，不对，改成白色'
  assert.equal(propose(initial, raw, ['不要改背景']).kind, 'ambiguous')
  const proposal = propose(initial, raw)
  const later = confirm(initial, '播放器恢复放在右下角')
  assert.throws(() => applyProposal(later, proposal, raw))
  assert.throws(() => applyProposal(undoBrief(later), proposal, raw))
  assert.throws(() => applyProposal(initial, proposal, '背景改成黑色'))
})
