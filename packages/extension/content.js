(() => {
  const INSTANCE_SELECTOR = '[data-instance]'
  const BUTTON_SELECTOR = 'article button[data-instance]'
  const TARGET_CLASS = '__heimdall_m01_target'
  const STATUS_ID = '__heimdall_m01_status'
  const GLOBAL_KEY = '__heimdallM01Probe'
  const TARGET_EVENT = 'heimdall:m01-target'
  const EXPECTED_INSTANCES = ['post-01.read', 'post-02.read']
  const holdLimit = key => key === 'F13' ? 10 : 30
  const TRIGGER_KEYS = new Set(['F8', 'F13'])

  const globals = globalThis
  if (globals[GLOBAL_KEY]) return

  function supportedPage() {
    if (location.protocol !== 'http:' ||
        !['127.0.0.1', 'localhost'].includes(location.hostname) ||
        location.pathname !== '/' || location.search || document.title !== 'Heimdall · 个人博客预览') return false
    const nodes = [...document.querySelectorAll(INSTANCE_SELECTOR)]
    return nodes.length === EXPECTED_INSTANCES.length &&
      EXPECTED_INSTANCES.every(id => nodes.some(node => node.matches(BUTTON_SELECTOR) && node.dataset.instance === id))
  }

  function validInstance(node, id) {
    return node?.isConnected && node.dataset.instance === id && supportedPage()
  }

  if (!supportedPage()) return

  const status = document.createElement('div')
  status.id = STATUS_ID
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')

  let listeners
  let holdTimer
  let point
  let selected
  let selectedId
  let selectedHadProbeClass = false
  let holdKey

  function announce(message) {
    status.textContent = message
  }

  function reportTarget(instanceId) {
    document.dispatchEvent(new CustomEvent(TARGET_EVENT, { detail: instanceId }))
  }

  function clearSelection() {
    clearTimeout(holdTimer)
    holdTimer = undefined
    holdKey = undefined
    if (selected && !selectedHadProbeClass) {
      selected.classList.remove(TARGET_CLASS)
      // A replacement or duplicate made with cloneNode(true) can inherit the outline.
      for (const node of document.querySelectorAll('.' + TARGET_CLASS)) {
        if (node.dataset.instance === selectedId) node.classList.remove(TARGET_CLASS)
      }
    }
    selected = undefined
    selectedId = undefined
    selectedHadProbeClass = false
  }

  function resetForReselect(message) {
    forgetPoint()
    clearSelection()
    reportTarget(null)
    announce(message)
  }

  function forgetPoint() {
    point = undefined
  }

  function onPointerMove(event) {
    if (!event.isTrusted) return
    forgetPoint()
    if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return
    const node = event.target.closest(BUTTON_SELECTOR)
    if (node) point = { x: event.clientX, y: event.clientY, time: event.timeStamp, node, id: node.dataset.instance }
  }

  function onPointerOut(event) {
    if (point && !point.node.contains(event.relatedTarget)) forgetPoint()
  }

  function onPageSelection(event) {
    if (selected && event.target.closest(BUTTON_SELECTOR + ', #reset')) {
      // A page click takes precedence. Sending null would erase the new page selection.
      clearSelection()
      announce('已切换为页面点选。移到目标上按 F8 或 F13 可重新定位。')
    }
  }

  function onKeyDown(event) {
    if (!event.isTrusted || !TRIGGER_KEYS.has(event.key) || event.isComposing) return
    // The page uses defaultPrevented to skip its own hit test and still handle the trusted key.
    event.preventDefault()
    if (event.repeat || holdTimer !== undefined) return

    if (!point || point.time > event.timeStamp || document.hidden || !document.hasFocus()) {
      resetForReselect('请移到本页的「阅读全文」按钮上，再按 F8 或 F13 选择。')
      return
    }

    // Stillness is valid only while the exact sampled node is still under the pointer.
    const hit = document.elementFromPoint(point.x, point.y)
    if (!hit || hit.matches('iframe, frame')) {
      resetForReselect('目标位于框架或已不可见，请重新选择本页元素。')
      return
    }

    const { node, id } = point
    if (hit.closest(INSTANCE_SELECTOR) !== node || !node.matches(':hover') || !validInstance(node, id)) {
      resetForReselect('指向目标已变化或不唯一，请重新移动光标后选择。')
      return
    }

    clearSelection()
    selected = node
    selectedId = id
    holdKey = event.key
    selectedHadProbeClass = selected.classList.contains(TARGET_CLASS)
    selected.classList.add(TARGET_CLASS)
    const seconds = holdLimit(holdKey)
    holdTimer = setTimeout(() => {
      document.dispatchEvent(new CustomEvent('heimdall:m01-expired', { detail: holdKey }))
      resetForReselect(`${seconds} 秒内没有收到 ${holdKey} 松开事件，本次选择已取消。请重新选择。`)
    }, seconds * 1000)
    reportTarget(id)
    const label = node.textContent?.trim().replace(/\s+/g, ' ').slice(0, 100) || '无文字标签'
    announce(`已定位 ${id} · ${label}。目标已固定，${holdKey} 松开后可移动指针。`)
  }

  // The page can abandon a hold without a physical keyup (Esc, device loss,
  // dialog switch). This event can only cancel a timer, never select or record.
  function abandon(event) {
    if (holdTimer === undefined || event.detail !== holdKey) return
    clearTimeout(holdTimer)
    holdTimer = undefined
    holdKey = undefined
    announce('本次按键已取消。请松开按键，再指向目标。')
  }

  function onKeyUp(event) {
    if (!event.isTrusted || event.key !== holdKey || holdTimer === undefined) return
    clearTimeout(holdTimer)
    holdTimer = undefined
    if (validInstance(selected, selectedId)) {
      announce(`${event.key} 已松开 · 当前目标 ${selectedId} 保持固定。按 F8 或 F13 可重新选择。`)
    } else {
      resetForReselect('页面目标已变化或标识重复，请重新选择。')
    }
  }

  function stopForFocusLoss() {
    resetForReselect('页面失焦或隐藏，本次选择已取消。移回页面后重新选择。')
  }

  function onMutations() {
    if (point && !validInstance(point.node, point.id)) forgetPoint()
    if (!selected) return
    if (!validInstance(selected, selectedId)) {
      resetForReselect('页面目标已变化或标识重复，请重新选择。')
    } else if (selected.getAttribute('aria-pressed') === 'false') {
      clearSelection()
      announce('页面已取消原选择，请重新选择。')
    }
  }

  const observer = new MutationObserver(onMutations)

  function start() {
    if (listeners) return
    document.body?.append(status)
    listeners = new AbortController()
    const { signal } = listeners
    const capture = { capture: true, signal }
    document.addEventListener('pointermove', onPointerMove, capture)
    document.addEventListener('pointerout', onPointerOut, capture)
    document.addEventListener('pointercancel', forgetPoint, capture)
    document.documentElement.addEventListener('pointerleave', forgetPoint, { signal })
    document.addEventListener('click', onPageSelection, capture)
    document.addEventListener('heimdall:m01-cancel-hold', abandon, { signal })
    document.addEventListener('keydown', onKeyDown, capture)
    document.addEventListener('keyup', onKeyUp, capture)
    window.addEventListener('blur', stopForFocusLoss, { signal })
    window.addEventListener('pagehide', stopForFocusLoss, { signal })
    document.addEventListener('visibilitychange', onVisibilityChange, { signal })
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-instance', 'aria-pressed'],
    })
    announce('M01 已启用 · 移到唯一目标上按 F8 或 F13。')
  }

  function onVisibilityChange() {
    if (document.hidden) stopForFocusLoss()
  }

  function stop() {
    listeners?.abort()
    listeners = undefined
    observer.disconnect()
    forgetPoint()
    clearSelection()
    reportTarget(null)
    status.remove()
  }

  function state() {
    return { supported: supportedPage(), enabled: Boolean(listeners), selected: selectedId }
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
