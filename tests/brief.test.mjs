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
