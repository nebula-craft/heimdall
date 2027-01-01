import type { Brief } from './brief.js'
import { plan, type Plan, type Target } from './change.js'

export type OperationPhase = 'working' | 'previewed' | 'approved' | 'copied'

export type Operation = {
  id: string
  revision: number
  pageRevision: number
  target: Target
  instruction: string
  phase: OperationPhase
  plan?: Plan
}

export function createOperation(
  id: string,
  target: Target,
  instruction: string,
  pageRevision: number,
): Operation {
  if (!id.trim()) throw new Error('操作编号不能为空。')
  if (!Number.isInteger(pageRevision) || pageRevision < 0) throw new Error('页面版本无效。')
  return { id, revision: 0, pageRevision, target, instruction, phase: 'working' }
}

export function editOperation(
  operation: Operation,
  update: { target?: Target; instruction?: string; pageRevision: number },
): Operation {
  if (!Number.isInteger(update.pageRevision) || update.pageRevision < operation.pageRevision) {
    throw new Error('页面版本不能回退。')
  }
  return {
    id: operation.id,
    revision: operation.revision + 1,
    pageRevision: update.pageRevision,
    target: update.target ?? operation.target,
    instruction: update.instruction ?? operation.instruction,
    phase: 'working',
  }
}

function requireCurrentPage(operation: Operation, pageRevision: number) {
  if (operation.pageRevision !== pageRevision) throw new Error('页面已变化，请重新选择目标。')
}

export function previewOperation(operation: Operation, pageRevision: number, brief?: Brief, manualDelta?: number): Operation {
  requireCurrentPage(operation, pageRevision)
  if (operation.phase !== 'working') throw new Error('请先编辑当前操作，再生成预览。')
  return { ...operation, phase: 'previewed', plan: plan(operation.target, operation.instruction, brief, manualDelta) }
}

export function approveOperation(operation: Operation, pageRevision: number): Operation {
  requireCurrentPage(operation, pageRevision)
  if (!operation.plan || !['previewed', 'approved', 'copied'].includes(operation.phase)) {
    throw new Error('只有当前版本的预览可以确认。')
  }
  return { ...operation, phase: 'approved' }
}

export function markOperationCopied(operation: Operation, pageRevision: number): Operation {
  requireCurrentPage(operation, pageRevision)
  if (!operation.plan || operation.phase !== 'approved') throw new Error('复制前需要确认当前预览。')
  return { ...operation, phase: 'copied' }
}
