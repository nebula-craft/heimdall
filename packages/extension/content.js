(() => {
  const INSTANCE_SELECTOR = '[data-instance]'
  const STATUS_ID = '__heimdall_m01_status'
  const GLOBAL_KEY = '__heimdallM01Probe'
  const TARGET_EVENT = 'heimdall:m01-target'
  const EXPECTED_INSTANCES = ['post-01.read', 'post-02.read']
  const MAX_SAMPLE_AGE_MS = 500
  const MAX_SAMPLES = 32
  const MAX_KEY_HOLD_MS = 5000

  const globals = globalThis
  if (globals[GLOBAL_KEY]) return

  const matches = () => [...document.querySelectorAll(INSTANCE_SELECTOR)]
  const localPage = location.protocol === 'http:' &&
    (location.hostname === '127.0.0.1' || location.hostname === 'localhost') &&
    location.pathname === '/' && !location.search

  function supportedPage() {
    if (!localPage || document.title !== 'Heimdall · 个人博客预览') return false
    const ids = matches().map(node => node.getAttribute('data-instance'))
    return EXPECTED_INSTANCES.every(id => ids.filter(value => value === id).length === 1) &&
      ids.length === EXPECTED_INSTANCES.length
  }

  if (!supportedPage()) return

  const status = document.createElement('div')
  status.id = STATUS_ID
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  document.body?.append(status)

  let enabled = false
  let held = false
  let holdTimer
  let selected
  let selectedId
  let selectedHadProbeClass = false
  const samples = []

  function announce(message) {
    status.textContent = message
  }

  function reportTarget(instanceId) {
    document.dispatchEvent(new CustomEvent(TARGET_EVENT, { detail: instanceId }))
  }

  function clearSelection() {
    if (selected && !selectedHadProbeClass) selected.classList.remove('__heimdall_m01_target')
    selected = undefined
    selectedId = undefined
    selectedHadProbeClass = false
  }

  function resetForReselect(message) {
    clearSelection()
    reportTarget(null)
    announce(message)
  }

  function uniqueInstance(node) {
    if (!(node instanceof HTMLElement) || !node.isConnected) return
    const id = node.getAttribute('data-instance')
    if (!id) return
    const sameId = matches().filter(candidate => candidate.getAttribute('data-instance') === id)
    if (sameId.length !== 1 || sameId[0] !== node) return
    return id
  }

  function recentPoint(keyTime) {
    for (let index = samples.length - 1; index >= 0; index -= 1) {
      const sample = samples[index]
      const age = keyTime - sample.time
      if (age >= 0 && age <= MAX_SAMPLE_AGE_MS) return sample
    }
  }

  function onPointerMove(event) {
    if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return
    samples.push({ x: event.clientX, y: event.clientY, time: event.timeStamp })
    while (samples.length > MAX_SAMPLES) samples.shift()
    while (samples.length && event.timeStamp - samples[0].time > MAX_SAMPLE_AGE_MS) samples.shift()
  }

  function onKeyDown(event) {
    if (!enabled || event.key !== 'F8' || event.isComposing || event.repeat) return
    event.preventDefault()
    event.stopImmediatePropagation()
    held = true
    clearTimeout(holdTimer)
    holdTimer = setTimeout(() => {
      held = false
      samples.length = 0
      resetForReselect('没有收到 F8 松开事件，本次选择已取消。请重新选择。')
    }, MAX_KEY_HOLD_MS)

    const point = recentPoint(event.timeStamp)
    if (!point) {
      resetForReselect('未取得近期指向位置。移到目标上，再按 F8 重新选择。')
      return
    }

    const hit = document.elementFromPoint(point.x, point.y)
    if (!hit || hit.matches('iframe, frame')) {
      resetForReselect('目标位于框架或已不可见，请重新选择本页元素。')
      return
    }

    const node = hit.closest(INSTANCE_SELECTOR)
    const id = node && uniqueInstance(node)
    if (!node || !id) {
      resetForReselect('没有找到唯一的 data-instance 目标，请重新选择。')
      return
    }

    clearSelection()
    selected = node
    selectedId = id
    selectedHadProbeClass = selected.classList.contains('__heimdall_m01_target')
    selected.classList.add('__heimdall_m01_target')
    reportTarget(id)
    const label = node.textContent?.trim().replace(/\s+/g, ' ').slice(0, 100) || '无文字标签'
    announce(`已定位 ${id} · ${label}。目标已固定，F8 松开后可移动指针。`)
  }

  function onKeyUp(event) {
    if (event.key !== 'F8' || !held) return
    held = false
    clearTimeout(holdTimer)
    if (selected && uniqueInstance(selected) === selectedId) {
      announce(`F8 已松开 · 当前目标 ${selectedId} 保持固定。按 F8 可重新选择。`)
    }
  }

  function stopForFocusLoss() {
    if (!held && !enabled) return
    held = false
    clearTimeout(holdTimer)
    samples.length = 0
    resetForReselect('页面失焦或隐藏，本次选择已取消。移回页面后重新选择。')
  }

  function onMutations() {
    if (!selected) return
    const id = selected.getAttribute('data-instance')
    if (!selected.isConnected || !id || id !== selectedId || uniqueInstance(selected) !== selectedId) {
      resetForReselect('页面目标已变化或标识重复，请重新选择。')
    }
  }

  const observer = new MutationObserver(onMutations)

  function start() {
    if (enabled) return
    document.body?.append(status)
    enabled = true
    document.addEventListener('pointermove', onPointerMove, { capture: true, passive: true })
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('blur', stopForFocusLoss)
    document.addEventListener('visibilitychange', onVisibilityChange)
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-instance'],
    })
    announce('M01 已启用 · 移到唯一目标上按 F8。')
  }

  function onVisibilityChange() {
    if (document.hidden) stopForFocusLoss()
  }

  function stop() {
    enabled = false
    held = false
    clearTimeout(holdTimer)
    samples.length = 0
    clearSelection()
    reportTarget(null)
    document.removeEventListener('pointermove', onPointerMove, true)
    document.removeEventListener('keydown', onKeyDown, true)
    document.removeEventListener('keyup', onKeyUp, true)
    window.removeEventListener('blur', stopForFocusLoss)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    observer.disconnect()
    status.remove()
  }

  function state() {
    return { supported: supportedPage(), enabled, selected: selectedId }
  }

  const probe = { start, stop, state }
  globals[GLOBAL_KEY] = probe
  if (globalThis.chrome?.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, respond) => {
      if (message?.source !== 'heimdall-m01') return
      if (message.command === 'start') start()
      else if (message.command === 'stop') stop()
      respond(state())
    })
  }
  start()
})()
