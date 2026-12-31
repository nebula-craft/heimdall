const status = document.querySelector('#status')
const toggle = document.querySelector('#toggle')

let currentTab
let probeEnabled = false

function localDemoUrl(rawUrl) {
  if (!rawUrl) return false
  try {
    const url = new URL(rawUrl)
    return url.protocol === 'http:' &&
      (url.hostname === '127.0.0.1' || url.hostname === 'localhost') &&
      url.pathname === '/' && !url.search
  } catch {
    return false
  }
}

async function send(command) {
  return chrome.tabs.sendMessage(currentTab.id, { source: 'heimdall-m01', command })
}

async function showState() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
  currentTab = tab
  if (!tab?.id || !localDemoUrl(tab.url)) {
    status.textContent = '请先打开本机演示页 http://127.0.0.1:4173/。'
    toggle.textContent = '仅支持本地演示页'
    return
  }

  try {
    const state = await send('status')
    probeEnabled = state.enabled
  } catch {
    probeEnabled = false
  }

  status.textContent = probeEnabled
    ? '当前页已启用。悬停在「阅读全文」上按 F8 或 F13，可固定该按钮。'
    : '点击后只在当前页临时启用 M01 命中。'
  toggle.textContent = probeEnabled ? '停止页面命中' : '授权并启用页面命中'
  toggle.disabled = false
}

toggle.addEventListener('click', async () => {
  toggle.disabled = true
  try {
    if (probeEnabled) {
      await send('stop')
      await chrome.scripting.removeCSS({
        target: { tabId: currentTab.id, frameIds: [0] },
        files: ['content.css'],
      })
      window.close()
      return
    }

    await chrome.scripting.insertCSS({
      target: { tabId: currentTab.id, frameIds: [0] },
      files: ['content.css'],
    })
    await chrome.scripting.executeScript({
      target: { tabId: currentTab.id, frameIds: [0] },
      files: ['content.js'],
    })
    const state = await send('status')
    if (!state.supported) {
      status.textContent = '当前页不是 Heimdall 个人博客演示，请重新选择本机演示页。'
      toggle.disabled = false
      return
    }
    await send('start')
    window.close()
  } catch {
    status.textContent = '无法在当前页启动。请确认本地演示页已加载，再打开扩展重试。'
    toggle.disabled = false
  }
})

showState().catch(() => {
  status.textContent = '无法读取当前标签页。请在 Chrome 的本机演示页上打开扩展。'
})
