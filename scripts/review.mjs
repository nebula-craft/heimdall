// Offline cross-check of the two browser exports. Print only fixed labels and validated numbers.
import { readFileSync, statSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const uint = n => Number.isSafeInteger(n) && n >= 0
const array = (v, check) => Array.isArray(v) && v.every(check)
function requireValid(ok) {
  if (!ok) throw new Error('格式或字段不符合复测导出规范')
}
function fields(value, names) {
  const allowed = names.split(' ')
  requireValid(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => allowed.includes(key)))
}

const prompts = ['original', 'expanded', 'expanded', 'original', 'original', 'expanded']
const outcomes = ['filled', 'cancelled', 'timeout', 'device', 'level', 'quiet', 'empty', 'service']
const decisions = ['preview', 'review', 'rejected', 'unfilled']
function median(values) {
  if (!values.length) return '—'
  values.sort((a, b) => a - b)
  const mid = Math.floor(values.length / 2)
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2
}

function voice(data) {
  fields(data, 'schema timings')
  const rows = data.timings
  requireValid(Array.isArray(rows) && rows.length <= prompts.length)
  const lines = [`读句对照 · 已记录 ${rows.length}/6 轮`]
  const good = t => t.preview && t.article === '02' && t.deltaPx === 16 &&
    t.withdrawnPx === 12 && t.topsPx?.[0] === 24 && t.topsPx[1] === 40
  let complete = rows.length === prompts.length
  rows.forEach((t, index) => {
    fields(t, 'expected article key outcome error generation readyMs micMs releaseMs audioMs exact expandedExact decision preview deltaPx withdrawnPx topsPx')
    const filled = t.outcome === 'filled'
    requireValid(t.expected === prompts[index] && ['01', '02', null].includes(t.article) &&
      ['F8', 'F13'].includes(t.key) && outcomes.includes(t.outcome) && decisions.includes(t.decision) &&
      filled === (t.decision !== 'unfilled') && t.preview === (t.decision === 'preview') &&
      typeof t.exact === 'boolean' && typeof t.expandedExact === 'boolean' && !(t.exact && t.expandedExact) &&
      (filled || (!t.exact && !t.expandedExact)) && uint(t.audioMs) && t.audioMs <= 30000 &&
      [t.readyMs, t.micMs].every(ms => uint(ms) || (!filled && ms === null)) &&
      (filled ? uint(t.releaseMs) && t.audioMs > 0 : t.releaseMs === null) &&
      (t.generation === undefined || (filled && uint(t.generation))) &&
      (t.error === undefined || (t.outcome === 'service' && typeof t.error === 'string')) &&
      [t.deltaPx, t.withdrawnPx].every(n => n === undefined || (t.preview && Number.isSafeInteger(n))) &&
      (t.topsPx === undefined || (t.preview && array(t.topsPx, Number.isSafeInteger) && t.topsPx.length === 2)))
    const reasons = []
    if (t.key !== 'F8') reasons.push('非 F8')
    if (t.article !== '02') reasons.push('目标异常')
    if (t.preview && !good(t)) reasons.push('预览错误或缺少位移证据')
    if (['service', 'device', 'level'].includes(t.outcome)) reasons.push('识别或设备异常')
    if (reasons.length) {
      complete = false
      lines.push(`第 ${index + 1} 轮需复核 · ${reasons.join('、')}`)
    }
  })
  for (const [expected, label] of [['original', '短句'], ['expanded', '长句']]) {
    const group = rows.filter(t => t.expected === expected)
    const hits = group.filter(t => expected === 'original' ? t.exact : t.expandedExact).length
    const filled = group.filter(t => t.outcome === 'filled')
    const counts = decisions.slice(1).map(d => group.filter(t => t.decision === d).length)
    lines.push(group.length ? `${label} · 逐字命中 ${hits}/${group.length} · 正确位移预览 ${group.filter(good).length}/${group.length}` +
      ` · 待核对 ${counts[0]} · 拒绝 ${counts[1]} · 未回填 ${counts[2]}（含取消 ${group.filter(t => t.outcome === 'cancelled').length}）` +
      ` · 回填轮首帧/松手至回填中位数 ${median(filled.map(t => t.readyMs))}/${median(filled.map(t => t.releaseMs))} ms` :
      `${label} · 未测`)
  }
  lines.push('逐字命中取自页面标记，单独复算目标、撤回值、位移和两个按钮位置。漏选、口误和否定词请核对现场记录。')
  return { kind: 'voice', lines, complete }
}

const stages = new Map([['idle', 0], ['short', 10], ['long', 5], ['rapid', 20], ['timeout', 2], ['reconnect', 2]])
const names = ['held', 'unplugged', 'replug', 'probe']
function checkReconnect(run, issues) {
  const parts = run.phases
  requireValid(Array.isArray(parts) && parts.length <= 4)
  parts.forEach((p, i) => {
    fields(p, 'name atMs repeats firstRepeatMs lastRepeatMs')
    const { atMs, repeats, firstRepeatMs: first, lastRepeatMs: last } = p
    requireValid(p.name === names[i] && uint(atMs) && uint(repeats) &&
      (repeats ? uint(first) && uint(last) : first === null && last === null))
    const end = parts[i + 1]?.atMs ?? run.elapsedMs
    if (atMs > end || (repeats && (first < atMs || last > end || first > last || (repeats === 1 && first !== last)))) {
      issues.push('分段时间异常')
    }
  })
  if (parts.reduce((n, p) => n + p.repeats, 0) !== run.repeats) issues.push('连发计数不一致')
  if (parts[1]?.repeats || parts[2]?.repeats) issues.push('拔线或重连期间连发')
  if (run.heldAcrossReconnect || run.crossBoundaryMs !== undefined) issues.push('跨段未释放')
  if (parts.length !== 4) issues.push('拔插标记不全')
  else {
    const [start, unplug, replug, probe] = parts.map(p => p.atMs)
    if (start !== 0 || replug - unplug < 2000 || probe - replug < 5000) issues.push('观察时间不足')
    const [down, up, next, end] = run.events.map(e => e.atMs)
    if (!(down < unplug && up < replug && next >= probe && end - next < 1000)) issues.push('释放或恢复短按异常')
    for (const [phase, a, b] of [[parts[0], down, up], [parts[3], next, end]]) {
      if (phase.repeats && !(phase.firstRepeatMs >= a && phase.lastRepeatMs <= b)) issues.push('连发超出按键区间')
    }
  }
  return ' · 连发（按住/拔线/重连/短按）' + names.map((_, i) => parts[i]?.repeats ?? '—').join('/')
}

function pico(data) {
  fields(data, 'schema source runs')
  requireValid(data.source === 'browser-f13' && Array.isArray(data.runs))
  const lines = ['Pico · 浏览器记录']
  const order = []
  let complete = true
  for (const run of data.runs) {
    fields(run, 'stage expected elapsedMs down up repeats holdsMs errors events phases heldAcrossReconnect crossBoundaryMs')
    const { stage, elapsedMs, events, holdsMs, errors } = run
    requireValid(stages.has(stage) && run.expected === stages.get(stage) &&
      [elapsedMs, run.down, run.up, run.repeats].every(uint) && array(holdsMs, uint) &&
      array(errors, s => typeof s === 'string') && Array.isArray(events) &&
      (run.heldAcrossReconnect === undefined || run.heldAcrossReconnect === true) &&
      (run.crossBoundaryMs === undefined || uint(run.crossBoundaryMs)))
    const issues = []
    if (errors.length) issues.push(errors.includes('页面失焦，本组需重测') ? '失焦需复测' : '台架报错')
    const pairs = []
    let down, downs = 0, last = 0
    for (const event of events) {
      fields(event, 'edge atMs')
      const { edge, atMs } = event
      requireValid(['down', 'up'].includes(edge) && uint(atMs))
      if (atMs < last || atMs > elapsedMs) issues.push('事件时间异常')
      last = atMs
      if (edge === 'down') {
        downs++
        if (down !== undefined) issues.push('重复按下')
        else down = atMs
      } else {
        if (down === undefined) issues.push('孤立松开')
        else if (!(stage === 'reconnect' && run.phases?.[2]?.atMs <= atMs && down < run.phases[2].atMs)) {
          pairs.push(atMs - down)
        } else issues.push('跨重连松开不计入配对')
        down = undefined
      }
    }
    if (down !== undefined) issues.push('未松开')
    if (downs !== run.down || events.length - downs !== run.up ||
        pairs.length !== holdsMs.length || pairs.some((n, i) => n !== holdsMs[i])) issues.push('事件与汇总不符')
    if (pairs.length !== run.expected) issues.push('配对数异常')
    if (stage === 'short' || stage === 'reconnect') order.push(stage)
    if (stage === 'idle' && (elapsedMs < 30000 || run.repeats)) issues.push('静置异常')
    if (stage === 'timeout' && Math.abs(pairs[0] - 30000) > 1000) issues.push('超时释放异常')
    let detail = ''
    if (stage === 'reconnect') detail = checkReconnect(run, issues)
    else requireValid(run.phases === undefined && !run.heldAcrossReconnect && run.crossBoundaryMs === undefined)
    const id = [...stages.keys()].indexOf(stage) + 1
    lines.push(`0${id} · 配对 ${pairs.length}/${run.expected}${detail} · ${issues.length ? [...new Set(issues)].join('、') : '记录相符'}`)
    if (issues.length) complete = false
  }
  if (order.join() !== 'short,reconnect,reconnect') {
    lines.push('需按顺序保留 02 一组、06 两组。缺组视为未测，额外轮次请人工复核。')
    complete = false
  }
  lines.push('请另核对串口、拔插动作和双向锁定。浏览器计数无法确认设备来源或实体测试结论。')
  return { kind: 'pico', lines, complete }
}

export function review(data) {
  requireValid(data?.schema === 2)
  return data.source === undefined ? voice(data) : pico(data)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = process.argv.slice(2)
  const seen = new Set()
  if (!files.length || files.length > 2) {
    console.error('用法：node scripts/review.mjs <一份或两份复测 JSON>')
    process.exitCode = 2
  } else files.forEach((file, i) => {
    try {
      const stat = statSync(file)
      requireValid(stat.isFile() && stat.size <= 1024 * 1024)
      const result = review(JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')))
      requireValid(!seen.has(result.kind))
      seen.add(result.kind)
      console.log(result.lines.join('\n'))
      console.log(result.complete ? '记录齐全，请按分项结果判读。' : '记录不全或异常，请保留原件复核。')
      if (!result.complete && !process.exitCode) process.exitCode = 1
    } catch {
      console.error(`第 ${i + 1} 份无法核对。请使用不同类型的原始 schema 2 复测 JSON，单份不超过 1 MiB。`)
      process.exitCode = 2
    }
  })
}
