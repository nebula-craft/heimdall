import { applyProposal, createBrief, projectDraft, propose, undoBrief, type Brief, type Proposal } from '../../packages/core/brief.js'

export function projectPanel(cancelInput: () => void, busy: () => boolean, changed: (brief: Brief) => void) {
  const get = (id: string) => document.getElementById(id)!
  const button = (id: string) => get(id) as HTMLButtonElement
  const modal = get('project-dialog') as HTMLDialogElement
  const input = get('followup') as HTMLTextAreaElement
  const apply = button('apply-project')
  const undo = button('undo-project')
  const copy = button('copy-project')
  const note = get('project-status')
  let current = createBrief()
  let pending: Proposal | undefined

  let revision = 0
  let copying = false

  function syncCopy() {
    copy.disabled = copying || busy() || !!input.value.trim()
    button('clear-followup').disabled = !input.value
  }

  function discard() {
    revision++
    pending = undefined
    apply.disabled = true
    syncCopy()
    note.textContent = ''
    note.className = ''
  }

  function render() {
    input.value = ''
    discard()
    get('project-version').textContent = '第 ' + current.version + ' 版'
    get('project-draft').textContent = projectDraft(current)
    const position = current.items.find(item => item.id === 'player')?.position
    button('resume-example').textContent = position ? '移到' + (position === '右下角' ? '左下角' : '右下角') : '恢复播放器'
    button('defer-example').hidden = !position
    const sources = get('project-sources')
    sources.replaceChildren()
    for (const seg of current.segments) {
      const li = document.createElement('li')
      const cited = current.items.filter(item => item.segmentId === seg.id && item.state !== 'withdrawn')
      li.textContent = seg.text
      if (!cited.length) {
        li.className = 'old-source'
        li.append('（已替换）')
      }
      sources.append(li)
    }
    const withdrawn = current.items.find(i => i.state === 'withdrawn')
    get('withdrawn').textContent = withdrawn ? '已撤回「' + withdrawn.value + '」，草稿不包含这项。' : ''
    undo.disabled = !current.history.length
  }

  function review() {
    discard()
    pending = propose(current, input.value)
    note.textContent = pending.summary
    apply.disabled = pending.kind !== 'change'
    if (apply.disabled) note.className = 'error'
  }

  button('open-project').onclick = () => {
    render()
    get('project-voice').append(get('voice'))
    get('project-audio').append(get('voice-status'), get('level'))
    modal.showModal()
    get('project-probe').textContent = ''
    cancelInput()
    input.focus()
  }
  function close() {
    modal.close()
    cancelInput()
    get('button-voice').append(get('voice'))
    get('button-audio').append(get('voice-status'), get('level'))
    input.value = ''
    discard()
  }
  button('close-project').onclick = close
  modal.oncancel = e => { e.preventDefault(); close() }
  input.oninput = () => { cancelInput(); discard() }
  function example(text: string) {
    cancelInput()
    input.value = text
    review()
  }
  button('resume-example').onclick = () => {
    const position = current.items.find(item => item.id === 'player')?.position
    example(!position ? '播放器也做了吧，放在右下角' : position === '右下角' ? '播放器移到左下角' : '播放器移到右下角')
  }
  button('background-example').onclick = () => {
    const color = current.items.find(item => item.id === 'background')?.value
    example('背景用黑色，不对，改成' + (color === '浅蓝色' ? '米白色' : '浅蓝色'))
  }
  button('defer-example').onclick = () => example('播放器先别做')
  button('conflict-example').onclick = () => example('这次直接用一个第三方 UI 框架')
  button('clear-followup').onclick = () => {
    cancelInput()
    input.value = ''
    discard()
    input.focus()
  }
  button('review-project').onclick = () => { cancelInput(); review() }
  apply.onclick = () => {
    if (!pending || pending.kind !== 'change' || pending.text !== input.value.trim()) return discard()
    cancelInput()
    current = applyProposal(current, pending, input.value)
    changed(current)
    render()
    note.textContent = '已更新本页项目草稿，原按钮预览已清除。'
  }
  undo.onclick = () => {
    cancelInput()
    current = undoBrief(current)
    changed(current)
    render()
    note.textContent = '已撤销上一步，已复制的文字不会改变。'
  }
  copy.onclick = async () => {
    if (input.value.trim() || copy.disabled) return
    cancelInput()
    const turn = revision
    copying = true
    syncCopy()
    try {
      await navigator.clipboard.writeText(projectDraft(current))
      if (turn === revision) note.textContent = '已复制项目草稿。尚未发送。'
    } catch {
      if (turn === revision) note.textContent = '请手动选中上方项目草稿复制。'
    } finally {
      copying = false
      syncCopy()
    }
  }

  return {
    modal, syncCopy,
    get brief() { return current },
    start() {
      discard()
      return (text: string) => {
        if (!modal.open) return
        input.value = text
        review()
      }
    },
    reset() { current = createBrief(); changed(current) },
  }
}
