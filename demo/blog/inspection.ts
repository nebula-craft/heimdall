import type { Plan } from '../../packages/core/change.js'

// The supported blog has two fixed article slots. Read the browser's actual
// coordinates, not the CSS property or the numbers shown in the draft.
const buttons = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>('article button[data-instance]')]
const template = document.querySelector('.entries')!.cloneNode(true) as HTMLElement
const original = buttons(template)
const top = (b: HTMLButtonElement) => b.getBoundingClientRect().top - b.closest('article')!.getBoundingClientRect().top

export function matchesPage(plan: Plan, root: Document = document) {
  const rows = buttons(root)
  const desktop = root.defaultView!.matchMedia('(min-width:960px)').matches
  const { change, target } = plan
  return rows.length === 2 && rows.some(b => b.dataset.instance === target.id) && rows.every((b, i) => {
    const selected = b.dataset.instance === target.id
    const delta = selected && desktop && change.kind === 'offset' ? change.delta : 0
    const label = selected && change.kind === 'label' ? change.value : original[i].textContent
    const rect = b.getBoundingClientRect()
    const card = b.closest('article')!.getBoundingClientRect()
    const title = root.createRange()
    title.selectNodeContents(b.closest('article')!.querySelector('h2')!)
    return b.dataset.instance === original[i].dataset.instance && b.textContent === label &&
      Math.abs(top(b) - (24 + delta)) < 0.1 && target.top === 24 &&
      rect.height > 0 && rect.bottom <= card.bottom && rect.left >= title.getBoundingClientRect().right + 6
  })
}

// Reuse the shipped stylesheet, including its real media queries. Frames
// contain only the original article template, label text and offset styles.
async function screen(section: HTMLElement, width: number, plan: Plan) {
  const host = section.querySelector<HTMLElement>('.screen')!
  const caption = section.querySelector('p')!
  const frame = document.createElement('iframe')
  frame.width = String(width)
  frame.height = '460'
  frame.sandbox.add('allow-same-origin')
  frame.title = section.querySelector('h3')!.textContent! + '文章区域'
  frame.tabIndex = -1
  frame.inert = true
  host.replaceChildren(frame)
  const doc = frame.contentDocument!
  doc.documentElement.lang = 'zh-CN'
  const css = document.head.querySelector('link[rel=stylesheet],style')!.cloneNode(true) as HTMLElement
  const ready = css.tagName === 'LINK' ? new Promise<void>((resolve, reject) => {
    css.onload = () => resolve()
    css.onerror = () => reject(new Error('无法载入博客样式'))
  }) : Promise.resolve()
  doc.head.append(css)
  doc.body.className = 'screen-sample'
  const main = doc.createElement('main')
  const canvas = doc.createElement('div')
  canvas.className = 'canvas'
  const paper = doc.createElement('div')
  paper.className = 'paper'
  paper.dataset.color = document.querySelector<HTMLElement>('.paper')!.dataset.color!
  paper.append(doc.importNode(template, true))
  canvas.append(paper)
  main.append(canvas)
  doc.body.append(main)
  await ready
  if (!frame.isConnected || doc.documentElement.clientWidth !== width) throw new Error('视口无效')
  const live = buttons(document)
  const rows = buttons(doc)
  const before = rows.map(top)
  function paint(after: boolean) {
    rows.forEach((b, i) => {
      const source = after ? live[i] : original[i]
      b.querySelector('span')!.textContent = source.querySelector('span')!.textContent
      b.style.setProperty('--heimdall-preview-delta', source.style.getPropertyValue('--heimdall-preview-delta'))
      b.setAttribute('aria-pressed', String(b.dataset.instance === plan.target.id))
    })
    caption.replaceChildren(...rows.map((b, i) => {
      const position = Math.round(top(b))
      const value = plan.change.kind === 'label' ? b.textContent :
        (position === before[i] ? position : before[i] + ' → ' + position) + ' px'
      const item = document.createElement('span')
      item.textContent = '文章 0' + (i + 1) + '　' + value
      return item
    }))
  }
  function fit() {
    const scale = Math.min(1, section.clientWidth / canvas.offsetWidth)
    frame.style.transform = 'scale(' + scale + ')'
    frame.height = String(canvas.offsetHeight)
    host.style.width = Math.floor(canvas.offsetWidth * scale) + 'px'
    host.style.height = Math.ceil(canvas.offsetHeight * scale) + 'px'
  }
  paint(true)
  fit()
  return { paint, fit, ok: before.every(v => v === 24) && matchesPage(plan, doc) }
}

export function inspection() {
  const modal = document.getElementById('inspection') as HTMLDialogElement
  const toggle = document.getElementById('inspect-toggle') as HTMLButtonElement
  const result = document.getElementById('inspect-result')!
  let revision = 0
  let observer: ResizeObserver | undefined
  let failed: (() => void) | undefined
  function close() {
    if (!modal.open) return
    revision++
    observer?.disconnect()
    toggle.onclick = null
    modal.close()
    for (const frame of modal.querySelectorAll('iframe')) frame.remove()
    const invalidate = failed
    failed = undefined
    invalidate?.()
  }
  modal.oncancel = e => { e.preventDefault(); close() }
  document.getElementById('inspect-close')!.onclick = close
  async function open(plan: Plan, invalidate: () => void) {
    const ticket = ++revision
    toggle.disabled = true
    toggle.textContent = '查看修改前'
    result.className = ''
    result.textContent = '正在核对两个视口…'
    for (const caption of modal.querySelectorAll('.screens p')) caption.textContent = ''
    modal.showModal()
    try {
      const sections = [...modal.querySelectorAll<HTMLElement>('.screens section')]
      if (!matchesPage(plan)) throw new Error('原页面有变化')
      const views = await Promise.all(sections.map((section, i) => screen(section, [960, 390][i], plan)))
      if (revision !== ticket) return
      if (views.some(view => !view.ok)) throw new Error('预览与草稿不符')
      observer = new ResizeObserver(() => views.forEach(view => view.fit()))
      sections.forEach(section => observer!.observe(section))
      const summary = plan.target.name + ' · ' + plan.diff +
        (plan.change.kind === 'offset' ? '，手机间距不变。' : '，两种宽度同步更新。') + '另一篇保持原样。'
      result.textContent = summary
      let after = true
      toggle.disabled = false
      toggle.onclick = () => {
        after = !after
        for (const view of views) { view.paint(after); view.fit() }
        toggle.textContent = after ? '查看修改前' : '查看修改后'
        result.textContent = after ? summary : '修改前 · 两篇文章均为「阅读全文」，距卡片顶部 24 px。'
      }
    } catch {
      if (revision !== ticket) return
      failed = invalidate
      result.className = 'error'
      result.textContent = '位置、文案或版面未通过核对。返回后将撤销预览，请检查文字长度及页面状态。'
    }
  }
  return { modal, open, close }
}
