'use strict'

const $ = id => document.getElementById(id)
const stage = $('stage')
const steps = {
  idle: [0, '开始后不要碰按键。计时满 30 秒再结束，观察有无误触。'],
  short: [10, '短按 10 次。每次松开后停 1 秒。'],
  long: [5, '按住约 2 秒后松开，共 5 次。'],
  rapid: [20, '快速轻按 20 次，每次都要完全松开。'],
  timeout: [2, '按住超过 30 秒，观察是否自动松开。继续按住 2 秒，物理松开后再短按一次。'],
  reconnect: [2, '按住时拔掉 USB，保持按住再接回。检查有无卡键或新按下，松开后再短按一次。'],
}
const historyRows = []
let run, started, downAt, timer

function showStep() {
  $('hint').textContent = steps[stage.value][1]
}
stage.onchange = showStep
showStep()

function render() {
  $('down').textContent = run.down
  $('up').textContent = run.up
  $('pairs').textContent = run.holdsMs.length + ' / ' + run.expected
  $('last').textContent = run.holdsMs.at(-1) ?? '—'
  $('state').textContent = downAt == null ? '计时中 · F13 未按下' : '计时中 · F13 已按下'
  $('state').parentElement.toggleAttribute('data-held', downAt != null)
  $('note').textContent = run.errors.join(' · ')
}

function tick() {
  run.elapsedMs = Math.round(performance.now() - started)
  $('clock').textContent = (Math.floor(run.elapsedMs / 100) / 10).toFixed(1) + ' s'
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
  timer = setInterval(tick, 100)
  render()
}

function warn(reason) {
  if (!run.errors.includes(reason)) run.errors.push(reason)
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
  render()
  $('state').parentElement.removeAttribute('data-held')
  $('state').textContent = '已结束 · 请核对串口记录'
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
  if (event.type === 'keydown') {
    if (event.repeat) {
      run.repeats++
      if (downAt == null) warn('无按下记录却收到连发')
      return
    }
    run.events.push({ edge: 'down', atMs })
    run.down++
    if (downAt != null) warn('未松开又收到按下')
    else downAt = atMs
  } else {
    run.events.push({ edge: 'up', atMs })
    run.up++
    if (downAt == null) warn('松开缺少对应按下')
    else run.holdsMs.push(atMs - downAt)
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
  const data = JSON.stringify({ source: 'browser-f13', runs: historyRows }, null, 2)
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
  link.download = 'heimdall-f13.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
