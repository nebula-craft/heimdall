// Local blog example. There is intentionally no session, delivery or send state here.
type Segment = Readonly<{ id: string; text: string }>
type Item = Readonly<{
  id: string
  key: 'site.type' | 'page.background' | 'component.player' | 'dependency.ui'
  state: 'active' | 'deferred' | 'constraint' | 'withdrawn'
  value: string
  segmentId: string
  supersedes?: string
  position?: string
}>
type Snapshot = Readonly<{ items: readonly Item[]; segments: readonly Segment[] }>
export type Brief = Snapshot & Readonly<{ version: number; history: readonly Snapshot[] }>
export type Proposal =
  | { kind: 'change'; base: Brief; text: string; player: Item; summary: string }
  | { kind: 'pending' | 'conflict' | 'ambiguous' | 'unchanged'; summary: string; conflictsWith?: string }

export const opening = [
  { id: 's1', text: '帮我做个个人博客' },
  { id: 's2', text: '背景用黑色，嗯，不对，改成米白色' },
  { id: 's3', text: '音乐播放器先别做' },
  { id: 's4', text: '不要引入第三方 UI 框架' },
]

const compact = (s: string) => s.replace(/[\s，。！？、,.!?…]/g, '')

// The four initial clauses are explicit demo inputs. Don't accept a partial
// project if a clause (especially the dependency constraint) is missing.
export function createBrief(segments: readonly Segment[] = opening): Brief {
  const [site, background, player, ui] = segments
  const correction = /^背景用(黑色|白色|米白色)(?:嗯)?不对改成(米白色|白色|黑色)$/.exec(compact(background?.text ?? ''))
  if (segments.length !== 4 || segments.some(s => !s.id.trim()) || new Set(segments.map(s => s.id)).size !== 4 ||
      !correction || correction[1] === correction[2] || !/^帮我做个个人博客$/.test(compact(site.text)) ||
      compact(player.text) !== '音乐播放器先别做' || compact(ui.text) !== '不要引入第三方UI框架') {
    throw new Error('初始项目要求不完整，请核对原话。')
  }
  const items: Item[] = [
    { id: 'blog', key: 'site.type', value: '个人博客', state: 'active', segmentId: site.id },
    { id: 'original', key: 'page.background', value: correction[1], state: 'withdrawn', segmentId: background.id },
    { id: 'background', key: 'page.background', value: correction[2], state: 'active', segmentId: background.id, supersedes: 'original' },
    { id: 'player', key: 'component.player', value: '音乐播放器', state: 'deferred', segmentId: player.id },
    { id: 'noUi', key: 'dependency.ui', value: '禁止引入第三方 UI 框架', state: 'constraint', segmentId: ui.id },
  ]
  return { version: 1, segments: segments.map(s => ({ ...s })), items, history: [] }
}

function item(brief: Brief, id: string) {
  return brief.items.find(entry => entry.id === id)!
}

export function propose(brief: Brief, raw: string, partials: readonly string[] = []): Proposal {
  const text = raw.trim()
  const sentence = compact(text)
  if (partials.some(part => /不|别|勿|禁止/.test(part) && !/不|别|勿|禁止/.test(sentence))) {
    return { kind: 'ambiguous', summary: '中间转写和原话的否定词不同，请核对后重写。' }
  }
  if (/^(要不|也许|能不能)/.test(sentence) || /[?？]$/.test(text)) {
    return { kind: 'pending', summary: '这是一个提议。现有要求保持不变，请先明确是否要改。' }
  }
  if (/第三方ui框架/i.test(sentence) && !/(不要|禁止|不能|不许)/.test(sentence)) {
    return { kind: 'conflict', conflictsWith: 'noUi',
      summary: '与「' + item(brief, 'noUi').value + '」冲突。保留原限制，请修改补充内容。' }
  }
  const match = /^(?:音乐)?播放器(?:也做了吧|恢复|加回来|也做吧)[，,。\s]*放在(右下角|左下角)[。！!]?$/.exec(text)
  if (!match) return { kind: 'ambiguous', summary: '请说明要改哪一项。当前可以恢复播放器并指定左下角或右下角。' }
  const previous = item(brief, 'player')
  const position = match[1]
  if (previous.position === position) return { kind: 'unchanged', summary: '播放器已在该位置，无需重复添加。' }
  const player = { ...previous, state: 'active' as const, position, segmentId: 'v' + (brief.version + 1) }
  const from = previous.position ?? '暂缓'
  return { kind: 'change', base: brief, text, player,
    summary: '音乐播放器由「' + from + '」改为「固定在' + position + '」。保留' + item(brief, 'background').value + '背景和原框架限制。' }
}

function snapshot({ items, segments }: Brief): Snapshot { return { items, segments } }

export function applyProposal(brief: Brief, proposal: Proposal, currentText: string): Brief {
  if (proposal.kind !== 'change' || proposal.base !== brief || currentText.trim() !== proposal.text) {
    throw new Error('要求或原话已变化，请重新预览。')
  }
  const { player, text } = proposal
  return {
    version: brief.version + 1,
    items: brief.items.map(i => i.id === player.id ? player : i),
    segments: [...brief.segments.slice(0, opening.length), { id: player.segmentId, text }],
    history: [...brief.history.slice(-19), snapshot(brief)],
  }
}

export function undoBrief(brief: Brief): Brief {
  const last = brief.history.at(-1)
  if (!last) return brief
  return { ...last, version: brief.version + 1, history: brief.history.slice(0, -1) }
}

export function projectDraft(brief: Brief) {
  const player = item(brief, 'player')
  const goal = player.position ? '在页面' + player.position + '放置音乐播放器' : '音乐播放器暂缓'
  return ['个人博客，背景用' + item(brief, 'background').value + '。', goal + '。', item(brief, 'noUi').value + '。'].join('\n')
}

export function buttonRules(brief: Brief) {
  const music = item(brief, 'player').state === 'deferred' ? '音乐播放器继续暂缓' : '本次不改音乐播放器'
  return ['仅此按钮，其他卡片不变', '保留原点击行为',
    '背景保持' + item(brief, 'background').value + '，' + music, '禁止新增第三方 UI 框架']
}
