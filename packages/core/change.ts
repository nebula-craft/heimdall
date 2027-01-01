import { buttonRules, createBrief, type Brief } from './brief.js'

export type Change =
  | { kind: 'offset'; delta: number; withdrawn?: number; originalDelta?: number }
  | { kind: 'label'; value: string }

export type Target = { id: string; name: string; label: string; top: number }
export type Plan = { target: Target; change: Change; scope: string; diff: string; draft: string }

// Only normalize complete spoken numbers in the offset grammar. Leave quoted labels untouched.
function normalizeNumbers(sentence: string) {
  const digits = '零一二三四五六七八九'
  return sentence.replace(/[0-9零一二三四五六七八九十]+/g, value => {
    if (/^[一二三四五六七八九]$/.test(value)) return String(digits.indexOf(value))
    const tens = /^([二三四五六七八九]?)十([一二三四五六七八九]?)$/.exec(value)
    if (!tens) return value
    return String(10 * (tens[1] ? digits.indexOf(tens[1]) : 1) + digits.indexOf(tens[2]))
  })
}

// Deliberately small grammar. Never extract a bare number from an unknown sentence.
export function parse(input: string): Change {
  const sentence = input.trim()
  const label = /^(?:把)?(?:这个)?(?:按钮)?(?:的)?(?:文案|文字)?(?:改成|改为|写成|写)\s*(?:“([^“”]+)”|「([^「」]+)」|"([^"]+)"|‘([^‘’]+)’)(?:[，,。]\s*(?:只改这一张[，,])?(?:点击后还是去原来的页面|保留原跳转|只换文字|流程照旧))?[。！]?$/.exec(sentence)
  if (label) {
    const value = label.slice(1).find(Boolean)!.trim()
    if (!value || [...value].length > 12 || /[\r\n\t]/.test(value)) {
      throw new Error('按钮文案请用 1 至 12 个字符，保持单行。')
    }
    return { kind: 'label', value }
  }
  const move = /^(?:把)?(?:这个)?(?:按钮)?(?:往|向)?([上下])移(?:动)?(\d{1,3})(?:像素|px)?(?:[，,。…\.]*不对[，,。…\.]*(?:改成|改为)?(\d{1,3})(?:像素|px)?)?[，,。]?(?:(?:手机上|手机端|移动端)(?:别动|不变|保持不变))?[。！]?$/i.exec(normalizeNumbers(sentence.replace(/[ \t]/g, '')))
  if (!move && /[十百零一二三四五六七八九0-9]+[，,。…\s]*(?:不?对)?[，,。…\s]*[十百零一二三四五六七八九0-9]+/.test(sentence) && /移|像素/.test(sentence)) {
    throw new Error('请核对方向、数字和「不对」是否完整。原话已保留，修改后再预览。')
  }
  if (!move) throw new Error('请一次只改一项。试试「下移 16 像素」或「文案改成“继续阅读”」。')
  const sign = move[1] === '下' ? 1 : -1
  const delta = sign * Number(move[3] ?? move[2])
  if (!delta) throw new Error('位移为 0，无需修改。')
  return move[3] ? { kind: 'offset', delta, withdrawn: sign * Number(move[2]) } : { kind: 'offset', delta }
}

export function plan(target: Target, input: string, brief: Brief = createBrief(), manualDelta?: number): Plan {
  let change = parse(input)
  if (manualDelta !== undefined) {
    if (change.kind !== 'offset' || !Number.isInteger(manualDelta) || Math.sign(manualDelta) !== Math.sign(change.delta)) {
      throw new Error('微调只能沿原方向改变距离。要换方向，请修改指令。')
    }
    if (manualDelta !== change.delta) change = { ...change, originalDelta: change.delta, delta: manualDelta }
  }
  let scope: string
  let diff: string
  let preserve: string
  if (change.kind === 'offset') {
    const top = target.top + change.delta
    if (top < 8 || top > 56) throw new Error('按钮距卡片顶部须在 8 至 56 px 之间。')
    scope = '仅桌面（视口宽度 ≥ 960 px）'
    diff = `距卡片顶部 ${target.top} → ${top} px`
    preserve = '窄屏布局和按钮文案保持不变'
  } else {
    if (change.value === target.label) throw new Error('文案与原文相同，请换一个新文案。')
    scope = '所有屏幕宽度'
    diff = `文案「${target.label}」→「${change.value}」`
    preserve = '按钮位置和样式保持不变'
  }
  const draft = [
    `个人博客首页 · ${target.name} · 「${target.label}」按钮（${target.id}）`,
    `${scope}，${diff}。`,
    [...buttonRules(brief), preserve].join('。') + '。',
    '如需修改共享规则，请先说明影响并等我确认。'
  ].join('\n')
  return { target, change, scope, diff, draft }
}

// A perfectly grammatical prefix can be the first half of a spoken correction.
// Keep the ordinary parser for typed or explicitly reviewed commands.
export function needsVoiceReview(change: Change, input: string) {
  return change.kind === 'offset' && (change.withdrawn === undefined ||
    !/(?:手机上|手机端|移动端)(?:别动|不变|保持不变)[。！]?$/.test(input.replace(/[ \t]/g, '').trim()))
}

// Offer a visible edit only after a failed parse. Never use this to issue a plan.
// Limit it to the two known opening errors, retaining a complete correction and scope.
export function directionEdit(input: string) {
  const prefix = /^下(?:一(?=十))?(?=[0-9一二三四五六七八九十])/.exec(input)?.[0]
  if (!prefix) return
  const edited = '下移' + input.slice(prefix.length)
  try {
    const change = parse(edited)
    if (change.kind === 'offset' && !needsVoiceReview(change, edited)) return { prefix, edited }
  } catch { /* More than the opening is unclear. Leave the entire sentence for manual review. */ }
}
