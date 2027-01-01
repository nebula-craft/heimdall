import type { VoiceTiming } from '../../packages/audio/voice.js'
import type { Plan } from '../../packages/core/change.js'

// Export only measurements and fixed categories. Never include a label, transcript or a device ID.
type Measurement = VoiceTiming & {
  article: '01' | '02' | null
  exact: boolean
  expandedExact: boolean
  expected?: 'original' | 'expanded'
  preview: boolean
  decision: 'preview' | 'review' | 'rejected' | 'unfilled'
  deltaPx?: number
  withdrawnPx?: number
  topsPx?: [number, number]
}

const timings: Measurement[] = []
const states = {
  unfilled: '无回填', cancelled: '取消', timeout: '超时', device: '中断', level: '测音量', quiet: '未收清',
  empty: '无文字', service: '服务异常', preview: '已预览', review: '待核对', rejected: '拒绝',
}
const get = (id: string) => document.getElementById(id)!
// Opt-in protocol for the Windows retest. Store the prompt, independent of what
// the recognizer returned. A cancellation counts, and never shifts the schedule.
export const trial = location.protocol === 'http:' && location.hash === '#voice-check'
const schedule = ['original', 'expanded', 'expanded', 'original', 'original', 'expanded'] as const
const correctOffset = (t: Measurement) => t.article === '02' && t.withdrawnPx === 12 &&
  t.deltaPx === 16 && t.topsPx?.[0] === 24 && t.topsPx[1] === 40
const unexpected = (t: Measurement) => t.article !== '02' || (t.preview && !correctOffset(t))
export const trialStopped = () => trial && (timings.length >= schedule.length || timings.some(unexpected))
function showTrial() {
  if (!trial) return
  const panel = get('trial')
  panel.hidden = false
  const alert = timings.some(unexpected)
  panel.classList.toggle('alert', alert)
  const done = trialStopped()
  const download = get('trial-export') as HTMLButtonElement
  download.disabled = timings.length === 0
  get('trial-progress').textContent = alert ? '目标或预览偏离预期，请停测' : done ? '六轮已结束，请导出本组' :
    `内置麦对照 · 第 ${timings.length + 1} / ${schedule.length} 轮`
  const hits = (expected: Measurement['expected']) => {
    const rows = timings.filter(t => t.expected === expected)
    return rows.filter(t => expected === 'original' ? t.exact : t.expandedExact).length + '/' + rows.length
  }
  const verb = schedule[timings.length] === 'original' ? '下移' : '向下移动'
  get('trial-phrase').textContent = done
    ? `逐字命中　下移 ${hits('original')}　向下移动 ${hits('expanded')}`
    : `${verb}十二，不对，十六像素，手机上别动。`
  get('trial-note').textContent = done ? '请保留全部记录。清空或刷新后才可重新开始。' :
    '启用麦克风，指向 02 按住 F8。看到「正在收音」再读，滑到 01 松开。取消也计一轮。'
}
showTrial()

function median(values: number[]) {
  if (!values.length) return '—'
  values.sort((a, b) => a - b)
  return (values[Math.floor(values.length / 2)] + values[Math.floor((values.length - 1) / 2)]) / 2
}

export function recordTurn(timing: VoiceTiming, target: string, text: string, review: boolean,
                           plan?: Plan, topsPx?: [number, number]) {
  const filled = timing.outcome === 'filled'
  const phrase = filled ? text.replace(/[，。！？、,.!?…\s]/g, '') : ''
  const turn: Measurement = {
    ...timing,
    expected: trial ? schedule[timings.length] : undefined,
    article: target === 'post-02.read' ? '02' : target === 'post-01.read' ? '01' : null,
    exact: phrase === '下移十二不对十六像素手机上别动',
    expandedExact: phrase === '向下移动十二不对十六像素手机上别动',
    decision: !filled ? 'unfilled' : plan ? 'preview' : review ? 'review' : 'rejected',
    preview: filled && !!plan,
  }
  if (turn.preview && plan?.change.kind === 'offset') {
    turn.deltaPx = plan.change.delta
    turn.withdrawnPx = plan.change.withdrawn
    turn.topsPx = topsPx
  }
  timings.push(turn)
  if (timings.length > 20) timings.shift()
  showTrial()
  const completed = timings.filter(t => t.outcome === 'filled')
  get('timing').hidden = false
  get('timing-count').textContent = String(completed.length)
  get('attempt-count').textContent = String(timings.length)
  const ready = median(completed.map(t => t.readyMs!))
  const release = median(completed.map(t => t.releaseMs!))
  const hits = timings.filter(t => t.expected === 'original' ? t.exact :
    t.expected === 'expanded' ? t.expandedExact : t.exact || t.expandedExact).length
  get('timing-summary').textContent = `示例句命中 ${hits}/${timings.length} · 收音中位 ${ready} ms · 回填中位 ${release} ms`
  const rows = timings.map(t => {
    const state = t.outcome === 'filled' ? states[t.decision] : states[t.outcome]
    const match = t.exact ? '原句' : t.expandedExact ? '长句' : '—'
    return [t.key, t.article, state, t.readyMs, t.micMs, t.releaseMs, t.audioMs, t.generation, match,
      t.withdrawnPx, t.deltaPx, t.topsPx?.join('/')].map(v => v ?? '—').join('  ')
  })
  get('timing-data').textContent = ['按键  目标  结果  收音  开麦  回填  音长  进程  命中  撤回  位移  01/02', ...rows].join('\n')
}

get('trial-export').onclick = get('export-timing').onclick = () => {
  const file = new Blob([JSON.stringify({ schema: 2, timings }, null, 2)], { type: 'application/json' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = trial ? 'heimdall-phrasing.json' : 'heimdall-voice.json'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
get('clear-timing').onclick = () => {
  timings.length = 0
  showTrial()
  for (const id of ['timing-data', 'timing-summary', 'timing-count', 'attempt-count']) get(id).textContent = ''
  const panel = get('timing') as HTMLDetailsElement
  panel.open = false
  panel.hidden = true
}
