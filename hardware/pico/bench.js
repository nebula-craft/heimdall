'use strict'

const $ = id => document.getElementById(id)
const stage = $('stage')
const steps = {
  idle: [0, '开始后不要碰按键。计时满 30 秒再结束，观察有无误触。'],
  short: [10, '短按 10 次。每次松开后停 1 秒。'],
  long: [5, '按住约 2 秒后松开，共 5 次。'],
  rapid: [20, '快速轻按 20 次，每次都要完全松开。'],
  timeout: [2, '按住超过 30 秒，观察是否自动松开。继续按住 2 秒，物理松开后再短按一次。'],
  reconnect: [2, '本组需用鼠标标记 3 次。保持按键按下，拔掉 USB 后立即点「已拔线」。'],
}
const phases = [
  ['held', '已拔线', steps.reconnect[1], 0],
  ['unplugged', '准备插回', '继续按住，断开至少 2 秒，先点「准备插回」，再插回 USB。', 2000],
  ['replug', '已松手，准备短按', '插回后保持按住，等设备就绪且已满 5 秒再松手。先点下方按钮，再短按。', 5000],
  ['probe', '', '短按一次（少于 1 秒），完全松开后结束本组。', 0],
]
const historyRows = []
let run, started, downAt, timer

function showStep() {
  $('hint').textContent = steps[stage.value][1]
}
stage.onchange = showStep
showStep()

function showMarker() {
  if (!run.phases) return
  const [, label, , wait] = phases[run.phases.length - 1]
  const left = wait - (run.elapsedMs - run.phases.at(-1).atMs)
  const text = left > 0 ? label + '（等 ' + Math.ceil(left / 1000) + ' 秒）' : label
  if ($('mark').textContent !== text) $('mark').textContent = text
  $('mark').hidden = !label
  $('mark').disabled = run.down === 0 || left > 0
}

function render() {
  $('down').textContent = run.down
  $('up').textContent = run.up
  $('pairs').textContent = run.holdsMs.length + ' / ' + run.expected
  $('last').textContent = run.holdsMs.at(-1) ?? '—'
  $('repeats').textContent = run.repeats
  if (run.phases) {
    $('hint').textContent = phases[run.phases.length - 1][2]
    showMarker()
  }
  $('state').textContent = downAt == null ? '计时中 · F13 未按下' : '计时中 · F13 已按下'
  $('state').parentElement.toggleAttribute('data-held', downAt != null)
  $('note').textContent = run.errors.join(' · ')
}

function tick() {
  run.elapsedMs = Math.round(performance.now() - started)
  $('clock').textContent = (Math.floor(run.elapsedMs / 100) / 10).toFixed(1) + ' s'
  showMarker()
}

function start() {
  run = {
    stage: stage.value, expected: steps[stage.value][0], elapsedMs: 0,
    down: 0, up: 0, repeats: 0, holdsMs: [], errors: [], events: [],
  }
  started = performance.now()
  downAt = null
  stage.disabled = $('export').disabled = true
  $('toggle').textContent = '结束本组'
  tick()
  if (run.stage === 'reconnect') run.phases = [newPhase(0)]
  timer = setInterval(tick, 100)
  render()
}

function warn(reason) {
  if (!run.errors.includes(reason)) run.errors.push(reason)
}

// A keyboard event cannot identify the USB device or detect unplugging. The
// operator marks boundaries. Never invent an up edge at a boundary.
function newPhase(index) {
  return {
    name: phases[index][0], atMs: run.elapsedMs,
    repeats: 0, firstRepeatMs: null, lastRepeatMs: null,
  }
}

$('mark').onclick = () => {
  const phase = run?.phases?.at(-1)
  if (!phase || phase.name === 'probe') return
  tick()
  if (phase.name === 'unplugged' && downAt != null) {
    run.heldAcrossReconnect = true
    warn('插回前未收到松开')
  }
  if (phase.name === 'replug') {
    if (run.down !== 1 || run.up !== 1 || downAt != null) warn('短按前未完成首对')
  }
  run.phases.push(newPhase(run.phases.length))
  render()
}

function end(interrupted = false) {
  if (!run) return
  clearInterval(timer)
  tick()
  if (interrupted) warn('页面失焦，本组需重测')
  if (downAt != null) warn('结束时未收到松开')
  if (run.stage === 'idle' && run.elapsedMs < 30000) warn('静置不足 30 秒')
  if (run.holdsMs.length !== run.expected) warn('配对数与计划不符')
  if (run.stage === 'timeout' && run.holdsMs.length &&
      Math.abs(run.holdsMs[0] - 30000) > 1000) warn('首对偏离 30 秒超过 1 秒，请复核')
  if (run.phases) {
    if (run.phases.length !== phases.length) warn('缺少拔插标记')
    if (run.holdsMs[1] >= 1000) warn('恢复短按达到 1 秒，请复核')
  }
  render()
  $('mark').hidden = true
  showStep()
  $('state').parentElement.removeAttribute('data-held')
  $('state').textContent = run.errors.length ? '本组异常 · 保留记录' : '页面检查通过 · 请核对串口记录'
  const row = document.createElement('li')
  const times = run.holdsMs
  const range = times.length ? ' · ' + Math.min(...times) + '–' + Math.max(...times) + ' ms' : ''
  row.textContent = [
    stage.selectedOptions[0].textContent, $('clock').textContent, '配对 ' + $('pairs').textContent + range,
    '系统连发 ' + run.repeats, ...run.errors,
  ].join(' · ')
  $('history').prepend(row)
  historyRows.push(run)
  run = null
  $('toggle').textContent = '开始本组'
  stage.disabled = $('export').disabled = false
}

function observe(event) {
  if (!run || !event.isTrusted || event.key !== 'F13') return
  event.preventDefault()
  const atMs = Math.max(0, Math.round(event.timeStamp - started))
  const phase = run.phases?.at(-1)
  if (event.type === 'keydown') {
    if (event.repeat) {
      const warnings = run.errors.length
      run.repeats++
      if (phase) {
        phase.repeats++
        phase.firstRepeatMs ??= atMs
        phase.lastRepeatMs = atMs
        if (phase.name === 'unplugged' || phase.name === 'replug') warn('拔线或重连期间仍有连发')
      }
      if (downAt == null) warn('无按下记录却收到连发')
      $('repeats').textContent = run.repeats
      if (warnings !== run.errors.length) $('note').textContent = run.errors.join(' · ')
      return
    }
    run.events.push({ edge: 'down', atMs })
    run.down++
    if (phase && phase.name !== 'probe' && run.down > 1) warn('恢复短按前有额外按下')
    if (downAt != null) warn('未松开又收到按下')
    else downAt = atMs
  } else {
    run.events.push({ edge: 'up', atMs })
    run.up++
    if (downAt == null) warn('松开缺少对应按下')
    else if (run.heldAcrossReconnect && run.crossBoundaryMs == null) {
      // The first up after re-enumeration cannot prove a fresh short press.
      run.crossBoundaryMs = atMs - downAt
      warn('跨重连的松开不计作配对')
    } else run.holdsMs.push(atMs - downAt)
    downAt = null
  }
  if (run.down > run.expected) warn('按下次数超出计划')
  render()
}

window.addEventListener('keydown', observe)
window.addEventListener('keyup', observe)
window.addEventListener('blur', () => end(true))
document.addEventListener('visibilitychange', () => { if (document.hidden) end(true) })
$('toggle').onclick = () => run ? end() : start()
$('export').onclick = () => {
  const data = JSON.stringify({ source: 'browser-f13', schema: 2, runs: historyRows }, null, 2)
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
  link.download = 'heimdall-f13.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
