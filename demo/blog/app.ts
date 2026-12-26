import { protections, type Target } from '../../packages/core/change.js'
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
let selection: { node: HTMLButtonElement; text: HTMLElement; target: Target } | undefined
let operation: Operation | undefined
let pageRevision = 0
let comparing = false

for (const protection of protections) {
  const li = document.createElement('li')
  li.textContent = protection
  get('protections').append(li)
}

function resetPreview(invalidateOperation = true) {
  const preview = operation?.plan
  if (selection && preview) {
    if (preview.change.kind === 'offset') selection.node.style.removeProperty('--delta')
    else if (selection.text.textContent === preview.change.value) selection.text.textContent = selection.target.label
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
  resetPreview(false)
  if (pageChanged) pageRevision += 1
  operation = undefined
  selection = undefined
  buttons().forEach(b => b.setAttribute('aria-pressed', 'false'))
  get('target').textContent = '请重新选择按钮'
  error(message)
}

function select(node?: HTMLButtonElement) {
  resetPreview(false)
  operation = undefined
  selection = undefined
  buttons().forEach(b => b.setAttribute('aria-pressed', 'false'))
  get('target').textContent = '请重新选择按钮'
  const id = node?.dataset.instance
  const text = node?.querySelector('span')
  if (!node || !id || !text || !node.isConnected || buttons().filter(b => b.dataset.instance === id).length !== 1) {
    error('未找到唯一的文章按钮，请重新指向。')
    return
  }
  const name = '文章 ' + id.split('.')[0].slice(-2)
  const top = Math.round(node.getBoundingClientRect().top - node.closest('article')!.getBoundingClientRect().top)
  selection = { node, text, target: { id, name, label: text.textContent!, top } }
  operation = createOperation(crypto.randomUUID(), selection.target, instruction.value, pageRevision)
  node.setAttribute('aria-pressed', 'true')
  get('target').textContent = name + '  ›  ' + text.textContent
}

function valid() {
  if (selection) {
    const { node, text, target } = selection
    const matches = buttons().filter(b => b.dataset.instance === target.id)
    const preview = operation?.plan
    const label = !comparing && preview?.change.kind === 'label' ? preview.change.value : target.label
    if (matches.length === 1 && matches[0] === node && node.contains(text) && text.textContent === label) return true
  }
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
  if (change.kind === 'offset') node.style.setProperty('--delta', (original ? 0 : change.delta) + 'px')
  else text.textContent = original ? target.label : change.value
}

button('preview').onclick = () => {
  resetPreview(false)
  if (!valid() || !selection) return
  try {
    if (!operation) operation = createOperation(crypto.randomUUID(), selection.target, instruction.value, pageRevision)
    else operation = editOperation(operation, { target: selection.target, instruction: instruction.value, pageRevision })
    const next = previewOperation(operation, pageRevision)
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
  resetPreview(false)
  if (operation) operation = editOperation(operation, { instruction: instruction.value, pageRevision })
}
undo.onclick = () => resetPreview()
button('reset').onclick = () => {
  instruction.value = initial
  select(buttons()[0])
}
function example(value: string) {
  resetPreview(false)
  instruction.value = value
  if (operation) operation = editOperation(operation, { instruction: instruction.value, pageRevision })
  instruction.focus()
}
button('move').onclick = () => example(initial)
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
    clearTarget('扩展已取消目标，请重新选择。')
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

let pointer: { x: number; y: number } | undefined
document.addEventListener('pointermove', e => { pointer = { x: e.clientX, y: e.clientY } })
function forget() { pointer = undefined }
const probe = get('probe')
let pressTimer: number | undefined
function endPress(message: string) {
  if (pressTimer === undefined) return
  window.clearTimeout(pressTimer)
  pressTimer = undefined
  probe.textContent = message
}
function interrupt() {
  forget()
  endPress('按键中断，请重新按 F8。')
}
document.documentElement.addEventListener('pointerleave', forget)
window.addEventListener('blur', interrupt)
document.addEventListener('visibilitychange', interrupt)
document.addEventListener('keydown', e => {
  if (e.key !== 'F8' || e.isComposing) return
  e.preventDefault()
  if (e.repeat || pressTimer !== undefined) return
  const hit = pointer && document.elementFromPoint(pointer.x, pointer.y)
  select(hit?.closest<HTMLButtonElement>('article button[data-instance]') ?? undefined)
  probe.textContent = 'F8 已按下 · 仅检测按键，未录音'
  pressTimer = window.setTimeout(() => endPress('30 秒内未检测到松键，请检查侧键映射。'), 30_000)
})
document.addEventListener('keyup', e => {
  if (e.key === 'F8') endPress('F8 已松开 · 可重新指向并按 F8')
})

function viewport() {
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
