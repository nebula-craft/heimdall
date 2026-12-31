import type { Operation } from './operation.js'

// A host must advance revisions even if an edit or selection is later undone.
export type DraftState = Readonly<{
  projectId: string
  sessionId: string
  agentId: string
  turn: number
  text: string
  revision: number
  anchor: number
  focus: number
  selectionRevision: number
  writable: boolean
}>

type Insertion = Readonly<{ requestId: string; expected: DraftState; append: string }>
type Receipt = { requestId: string; after: DraftState }
export type DraftHost = {
  read(): DraftState | undefined
  // Compare the entire expected snapshot and append at EOF in one native undo step.
  // Missing capabilities must leave this adapter disconnected. There is no send API.
  appendIfCurrent(insertion: Insertion): Promise<Receipt | undefined>
}

export type DraftPreview = Insertion & Readonly<{
  operationId: string
  targetId: string
  revision: number
  pageRevision: number
  instruction: string
  merged: string
}>
type Result = 'stale' | 'written' | 'unknown'

const version = (n: number) => Number.isSafeInteger(n) && n >= 0
function valid(state?: DraftState): state is DraftState {
  return !!state && state.writable === true && typeof state.text === 'string' &&
    [state.projectId, state.sessionId, state.agentId].every(id => typeof id === 'string' && id.trim()) &&
    [state.turn, state.revision, state.selectionRevision, state.anchor, state.focus].every(version) &&
    Math.max(state.anchor, state.focus) <= state.text.length
}

function sameTarget(a: DraftState, b: DraftState) {
  return a.projectId === b.projectId && a.sessionId === b.sessionId && a.agentId === b.agentId && a.turn === b.turn
}

export function createDraftProbe(host: DraftHost, current: () => Operation | undefined, timeoutMs = 3000) {
  let bound: { id: string; targetId: string; pageRevision: number; expected: DraftState } | undefined
  let active: DraftPreview | undefined
  let locked = false
  const written = new Map<string, number>()
  const attempts = new WeakMap<DraftPreview, Promise<Result>>()

  function cancel() {
    bound = active = undefined
  }

  function read() {
    try { return host.read() } catch { return undefined }
  }

  // Call before recording or composing, with the current operation already selected.
  function capture() {
    cancel()
    if (locked || typeof host.appendIfCurrent !== 'function') return false
    const op = current()
    const state = read()
    if (!op?.id.trim() || !op.target.id.trim() || !version(op.pageRevision) || !valid(state)) return false
    bound = { id: op.id, targetId: op.target.id, pageRevision: op.pageRevision, expected: Object.freeze({ ...state }) }
    return true
  }

  function unchanged(expected: DraftState) {
    const state = read()
    return valid(state) && sameTarget(expected, state) && state.revision === expected.revision &&
      state.text === expected.text && state.anchor === expected.anchor && state.focus === expected.focus &&
      state.selectionRevision === expected.selectionRevision
  }

  function preview(): DraftPreview | undefined {
    active = undefined
    const op = current()
    if (!bound || !op || op.id !== bound.id || op.target.id !== bound.targetId || op.pageRevision !== bound.pageRevision ||
        op.phase !== 'previewed' || !op.plan?.draft.trim() || !version(op.revision) ||
        op.revision <= (written.get(op.id) ?? -1) || !unchanged(bound.expected)) {
      cancel()
      return
    }
    const { expected } = bound
    const append = (expected.text ? '\n\n' : '') + op.plan.draft
    return active = Object.freeze({
      requestId: crypto.randomUUID(), expected, append, merged: expected.text + append,
      operationId: op.id, targetId: op.target.id, revision: op.revision,
      pageRevision: op.pageRevision, instruction: op.instruction,
    })
  }

  async function write(p: DraftPreview): Promise<Result> {
    if (p !== active || locked) return 'stale'
    cancel()
    const op = current()
    if (!op || op.phase !== 'previewed' || op.id !== p.operationId || op.revision !== p.revision ||
        op.target.id !== p.targetId || op.pageRevision !== p.pageRevision || op.instruction !== p.instruction ||
        !op.plan || (p.expected.text ? '\n\n' : '') + op.plan.draft !== p.append ||
        !unchanged(p.expected)) return 'stale'

    // No await between the last read and the host's atomic conditional append.
    // A lost receipt leaves this probe locked until a human checks the host.
    locked = true
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const { requestId, expected, append } = p
      const receipt = await Promise.race([
        host.appendIfCurrent({ requestId, expected, append }),
        new Promise<undefined>(resolve => { timer = setTimeout(resolve, timeoutMs) }),
      ])
      const after = receipt?.after
      if (receipt?.requestId !== requestId || !valid(after) || !sameTarget(expected, after) ||
          after.revision <= expected.revision || after.text !== p.merged) return 'unknown'
      written.set(p.operationId, p.revision)
      locked = false
      return 'written'
    } catch {
      return 'unknown'
    } finally {
      clearTimeout(timer)
    }
  }

  function confirm(p: DraftPreview): Promise<Result> {
    const prior = attempts.get(p)
    if (prior) return prior
    if (!p || p !== active) return Promise.resolve('stale')
    // Register before calling into the host, including synchronous re-entry.
    const result = Promise.resolve().then(() => write(p))
    attempts.set(p, result)
    return result
  }

  return { capture, preview, confirm, cancel }
}
