import { VoiceInput, type VoiceTiming } from '../../packages/audio/voice.js'
import { buttonRules, type Brief } from '../../packages/core/brief.js'
import type { Target } from '../../packages/core/change.js'
import { projectPanel } from './project.js'
import {
  approveOperation,
  createOperation,
  editOperation,
  markOperationCopied,
  previewOperation,
  type Operation,
} from '../../packages/core/operation.js'

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const button = (id: string) => get<HTMLButtonElement>(id)
const instruction = get<HTMLTextAreaElement>('instruction')
const details = get<HTMLDetailsElement>('details')
const desktop = matchMedia('(min-width: 960px)')
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('article button[data-instance]')]
const initial = instruction.value
const compare = button('compare')
const copy = button('copy')
const undo = button('undo')
const receipt = get('receipt')
const idle = receipt.textContent
const feedback = get('feedback')
const voice = new VoiceInput(button('voice'), get('voice-status'), get<HTMLMeterElement>('level'), {
  onInterrupt: () => endPress('收音已中断，请松开按键。'),
  onTiming: recordTiming,
  onCancel: () => project.syncCopy(),
})
let selection: { node: HTMLButtonElement; text: HTMLElement; target: Target } | undefined
let operation: Operation | undefined
let pageRevision = 0
let comparing = false
const triggerKeys = new Set(['F8', 'F13'])

const project = projectPanel(() => {
  interrupt()
  voice.edited()
}, () => voice.busy, brief => {
  pageRevision++
  resetPreview()
  showRules(brief)
})

function showRules(brief: Brief) {
  get('protections').replaceChildren(...buttonRules(brief).map(rule => {
    const li = document.createElement('li')
    li.textContent = rule
    return li
  }))
}
showRules(project.brief)

function resetPreview(invalidateOperation = true) {
  const preview = operation?.plan
  if (selection && preview) {
    if (preview.change.kind === 'offset') {
      // Clones may inherit our temporary inline style during a page redraw.
      selection.node.style.removeProperty('--heimdall-preview-delta')
      buttons().forEach(node => node.style.removeProperty('--heimdall-preview-delta'))
    } else if (selection.text.textContent === preview.change.value) selection.text.textContent = selection.target.label
  }
  if (invalidateOperation && operation) {
    operation = editOperation(operation, { instruction: operation.instruction, pageRevision })
  }
  comparing = false
  undo.disabled = compare.disabled = copy.disabled = true
  feedback.className = ''
  feedback.textContent = get('draft').textContent = get('diff').textContent = ''
  details.hidden = true
  details.open = false
  get('scope').textContent = '预览后将显示具体变化。'
  receipt.textContent = idle
}

function error(message: string) {
  feedback.className = 'error'
  feedback.textContent = message
}

function clearTarget(message: string, pageChanged = false) {
  interrupt()
  resetPreview(false)
  if (pageChanged) pageRevision += 1
  operation = undefined
  selection = undefined
  buttons().forEach(b => b.setAttribute('aria-pressed', 'false'))
  get('target').dataset.empty = ''
  get('target').textContent = pageChanged ? '原目标已失效' : '尚未选中按钮'
  error(message)
}

function select(node?: HTMLButtonElement) {
  const id = node?.dataset.instance
  const text = node?.querySelector('span')
  if (!node || !id || !text || !node.isConnected || buttons().filter(b => b.dataset.instance === id).length !== 1) {
    clearTarget('请指向唯一的「阅读全文」按钮后再按 F8 或 F13。')
    return
  }
  cancelPress()
  resetPreview(false)
  buttons().forEach(b => b.setAttribute('aria-pressed', 'false'))
  delete get('target').dataset.empty
  const name = '文章 ' + id.split('.')[0].slice(-2)
  const top = Math.round(node.getBoundingClientRect().top - node.closest('article')!.getBoundingClientRect().top)
  selection = { node, text, target: { id, name, label: text.textContent!, top } }
  operation = createOperation(crypto.randomUUID(), selection.target, instruction.value, pageRevision)
  node.setAttribute('aria-pressed', 'true')
  get('target').textContent = name + '  ›  ' + text.textContent
}

function valid() {
  if (!selection) {
    error('请重新选择唯一的文章按钮。')
    return false
  }
  const { node, text, target } = selection
  const matches = buttons().filter(b => b.dataset.instance === target.id)
  const preview = operation?.plan
  const label = !comparing && preview?.change.kind === 'label' ? preview.change.value : target.label
  if (matches.length === 1 && matches[0] === node && node.contains(text) && text.textContent === label) return true
  clearTarget('目标已变化或不唯一，请重新选择。', true)
  return false
}

function paint(original: boolean) {
  const preview = operation?.plan
  if (!preview || !selection || !valid()) return
  const { node, text, target } = selection
  const { change } = preview
  comparing = original
  copy.disabled = original
  if (change.kind === 'offset') node.style.setProperty('--heimdall-preview-delta', (original ? 0 : change.delta) + 'px')
  else text.textContent = original ? target.label : change.value
}

button('preview').onclick = previewChange
function previewChange() {
  cancelPress()
  if (!valid() || !selection) return
  resetPreview()
  try {
    if (!operation) operation = createOperation(crypto.randomUUID(), selection.target, instruction.value, pageRevision)
    else operation = editOperation(operation, { target: selection.target, instruction: instruction.value, pageRevision })
    const next = previewOperation(operation, pageRevision, project.brief)
    if (next.plan?.change.kind === 'offset' && !desktop.matches) {
      operation = editOperation(operation, { instruction: instruction.value, pageRevision })
      error('间距仅在桌面生效，请将窗口拉宽到 960 px 或以上。窄屏可预览文案。')
      return
    }
    // The DOM still holds the original label until the first paint.
    comparing = true
    operation = next
    paint(false)
    const title = selection.node.closest('article')!.querySelector('h2')!
    if (selection.node.getBoundingClientRect().left < titleRangeRight(title) + 6) {
      resetPreview()
      error('文案会遮挡文章标题，请缩短文案。')
      return
    }
    feedback.textContent = next.plan!.change.kind === 'offset' && next.plan!.change.withdrawn !== undefined
      ? `已撤回 ${Math.abs(next.plan!.change.withdrawn)} px，正在预览最终值。` : '正在预览，可按住看原样。'
    get('scope').textContent = next.plan!.scope
    get('diff').textContent = next.plan!.diff
    get('draft').textContent = next.plan!.draft
    details.hidden = false
    undo.disabled = compare.disabled = false
  } catch (reason) {
    resetPreview(false)
    error((reason as Error).message)
  }
}

function titleRangeRight(title: HTMLElement) {
  const range = document.createRange()
  range.selectNodeContents(title)
  return range.getBoundingClientRect().right
}

instruction.oninput = () => {
  cancelPress()
  voice.edited()
  resetPreview(false)
  if (operation) operation = editOperation(operation, { instruction: instruction.value, pageRevision })
}
undo.onclick = () => resetPreview()
button('reset').onclick = () => {
  project.reset()
  instruction.value = initial
  voice.edited()
  select(buttons()[0])
}
function example(value: string) {
  cancelPress()
  voice.edited()
  resetPreview(false)
  instruction.value = value
  if (operation) operation = editOperation(operation, { instruction: instruction.value, pageRevision })
  instruction.focus()
}
button('sample').onclick = () => {
  example(initial)
  previewChange()
}
button('move').onclick = () => example('下移 16 像素。手机上别动。')
button('rename').onclick = () => example('按钮文案改成“继续阅读”')
compare.onpointerdown = e => {
  if (e.button !== 0) return
  compare.setPointerCapture(e.pointerId)
  paint(true)
}
function release() { if (comparing) paint(false) }
compare.onlostpointercapture = compare.onpointercancel = compare.onpointerup = release
compare.onkeydown = e => {
  if (e.key === ' ' || e.key === 'Enter') {
    e.preventDefault()
    paint(true)
  }
}
compare.onkeyup = compare.onblur = window.onblur = release
document.addEventListener('visibilitychange', release)

copy.onclick = async () => {
  if (!operation?.plan || comparing || !valid()) return
  const snapshot = approveOperation(operation, pageRevision)
  operation = snapshot
  const draft = snapshot.plan!.draft
  copy.disabled = true
  try {
    await navigator.clipboard.writeText(draft)
    if (operation === snapshot) {
      operation = markOperationCopied(snapshot, pageRevision)
      receipt.textContent = '已复制到剪贴板。尚未发送。'
    }
  } catch {
    if (operation === snapshot) {
      details.open = true
      receipt.textContent = '剪贴板不可用，请手动选中上方草稿复制。'
    }
  } finally {
    if (operation === snapshot) copy.disabled = comparing
  }
}

document.querySelector('.entries')!.addEventListener('click', e => {
  const node = (e.target as Element).closest<HTMLButtonElement>('button[data-instance]')
  if (node) select(node)
})

document.addEventListener('heimdall:m01-target', event => {
  const instanceId = (event as CustomEvent<unknown>).detail
  if (instanceId === null) {
    if (!selection) return
    const { node, target } = selection
    const changed = !node.isConnected || buttons().filter(b => b.dataset.instance === target.id).length !== 1
    clearTarget(changed ? '原按钮已变化或标识重复，请重新选择。' : '请移到唯一的按钮上，再按 F8 或 F13 重新选择。', changed)
    return
  }
  if (typeof instanceId !== 'string') {
    clearTarget('扩展目标无效，请重新选择。', true)
    return
  }
  const matches = buttons().filter(node => node.dataset.instance === instanceId)
  if (matches.length !== 1) {
    clearTarget('扩展目标已失效或重复，请重新选择。', true)
    return
  }
  select(matches[0])
})

let pointer: { x: number; y: number; node: HTMLButtonElement; id?: string } | undefined
document.addEventListener('pointermove', e => {
  if (!e.isTrusted) return
  const node = (e.target as Element).closest<HTMLButtonElement>('article button[data-instance]')
  pointer = node && (e.pointerType === 'mouse' || e.pointerType === 'pen')
    ? { x: e.clientX, y: e.clientY, node, id: node.dataset.instance } : undefined
})
function forget() { pointer = undefined }
const probe = get('probe')
let pressTimer: number | undefined
let pressCountdown: number | undefined
let pressedKey: string | undefined
function endPress(message: string) {
  if (pressTimer === undefined) return
  window.clearTimeout(pressTimer)
  window.clearInterval(pressCountdown)
  pressTimer = undefined
  pressCountdown = undefined
  pressedKey = undefined
  const prompt = project.modal.open ? get('project-probe') : probe
  prompt.textContent = message
}
function cancelPress(message = '按键中断，请重新按 F8 或 F13。') {
  endPress(message)
  voice.cancel()
}
function interrupt() {
  forget()
  cancelPress()
}
document.documentElement.addEventListener('pointerleave', forget)
document.addEventListener('pointercancel', forget)
window.addEventListener('blur', interrupt)
window.addEventListener('pagehide', interrupt)
document.addEventListener('visibilitychange', () => { if (document.hidden) interrupt() })
let beforeKey: Operation | undefined
window.addEventListener('keydown', e => {
  if (!e.isTrusted || !triggerKeys.has(e.key)) return
  if (project.modal.open) {
    // Handle a project turn before the extension's document-level hit test.
    e.preventDefault()
    e.stopImmediatePropagation()
    if (!voice.enabled || e.repeat || e.isComposing || pressTimer !== undefined ||
        document.hidden || !document.hasFocus()) return
    beginPress(e, project.start(), get('project-probe'))
    project.syncCopy()
    return
  }
  beforeKey = operation
}, true)
document.addEventListener('keydown', e => {
  if (!e.isTrusted || e.isComposing) return
  if (e.key === 'Escape') {
    if (project.modal.open && voice.busy) e.preventDefault()
    return cancelPress('已取消本次输入。')
  }
  if (!triggerKeys.has(e.key) || e.repeat || pressTimer !== undefined || document.hidden || !document.hasFocus()) return
  // The extension publishes its validated target synchronously during capture.
  if (e.defaultPrevented && operation && beforeKey === operation) return
  if (!e.defaultPrevented) {
    e.preventDefault()
    const hit = pointer && document.elementFromPoint(pointer.x, pointer.y)
    const node = hit?.closest<HTMLButtonElement>('article button[data-instance]')
    select(node && node === pointer?.node && node.dataset.instance === pointer.id && node.matches(':hover')
      ? node : undefined)
  }
  if (!operation || !valid()) {
    probe.textContent = `${e.key} 未选中 · 请移动光标到文章按钮上`
    return
  }
  const held = operation
  beginPress(e, text => {
    if (operation !== held || !valid()) return
    instruction.value = text
    previewChange()
  }, probe)
})
function beginPress(e: KeyboardEvent, accept: (text: string) => void, prompt: HTMLElement) {
  const key = pressedKey = e.key
  const started = e.timeStamp
  prompt.textContent = `${key} 已按下 · 目标已锁定。先想好一句再说，松开结束（最长 30 秒）`
  pressTimer = window.setTimeout(() => cancelPress('30 秒内未检测到松键，请检查侧键映射。'), 30_000)
  pressCountdown = window.setInterval(() => {
    const remaining = Math.max(0, Math.ceil(30 - (performance.now() - started) / 1000))
    prompt.textContent = `${key} 已按下 · 还可说 ${remaining} 秒 · 松开结束`
  }, 1_000)
  voice.start(accept, key, started)
}
document.addEventListener('keyup', e => {
  if (!e.isTrusted || e.key !== pressedKey || pressTimer === undefined) return
  endPress(`${e.key} 已松开 · 可重新指向并按 F8 或 F13`)
  void voice.finish(e.timeStamp)
})

// Recent completed turns only. Keep raw speech, device IDs and draft text out of diagnostics.
type Measurement = VoiceTiming & { exact: boolean; preview: boolean; article: '01' | '02' | null }
const timings: Measurement[] = []
function recordTiming({ key, readyMs, micMs, releaseMs, audioMs, generation }: VoiceTiming) {
  if (project.modal.open) return
  const exact = instruction.value.replace(/[，。！？、,.\s]/g, '') === '下移十二不对十六像素手机上别动'
  const target = selection?.target.id
  timings.push({
    key, readyMs: Math.round(readyMs), micMs: Math.round(micMs), releaseMs: Math.round(releaseMs),
    audioMs: Math.round(audioMs), generation, exact, preview: !!operation?.plan,
    article: target === 'post-02.read' ? '02' : target === 'post-01.read' ? '01' : null,
  })
  if (timings.length > 20) timings.shift()
  const median = (field: 'readyMs' | 'releaseMs') => {
    const values = timings.map(t => t[field]).sort((a, b) => a - b)
    return (values[Math.floor(values.length / 2)] + values[Math.floor((values.length - 1) / 2)]) / 2
  }
  get('timing').hidden = false
  get('timing-count').textContent = String(timings.length)
  get('timing-summary').textContent = `示例句命中 ${timings.filter(t => t.exact).length}/${timings.length} · 收音中位 ${median('readyMs')} ms · 回填中位 ${median('releaseMs')} ms`
  const rows = timings.map(t => [t.key, t.readyMs, t.micMs, t.releaseMs, t.audioMs, t.generation ?? '-',
    t.exact ? '是' : '否', t.preview ? '是' : '否'].join('  '))
  get('timing-data').textContent = ['按键  收音  开麦  回填  音长  进程  命中  预览', ...rows].join('\n')
}
button('export-timing').onclick = () => {
  const file = new Blob([JSON.stringify({ schema: 1, timings }, null, 2)], { type: 'application/json' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = 'heimdall-voice.json'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
button('clear-timing').onclick = () => {
  timings.length = 0
  get('timing-data').textContent = get('timing-summary').textContent = get('timing-count').textContent = ''
  get<HTMLDetailsElement>('timing').open = false
  get('timing').hidden = true
}

function viewport() {
  cancelPress()
  get('viewport').textContent = desktop.matches ? '桌面预览' : '窄屏预览'
  if (operation?.plan?.change.kind === 'offset' && !desktop.matches) {
    resetPreview()
    error('已切换至窄屏，桌面预览已撤销。')
  }
}
desktop.onchange = viewport
new MutationObserver(() => { if (selection) valid() }).observe(document.querySelector('.paper')!, {
  subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-instance']
})
viewport()
select(buttons()[0])
