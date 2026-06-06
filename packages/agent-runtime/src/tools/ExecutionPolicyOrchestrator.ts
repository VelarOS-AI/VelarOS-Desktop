import { readStringScalar } from '@velaros/core/utils/unknownJsonRecord'

import type { ToolOrchestratorApi } from '../orchestration'

type OrchestratorStableErrorKind = 'stale-evidence'

interface OrchestratorErrorMapping {
  kind: OrchestratorStableErrorKind
  route: 'need-replay'
  sourceReason: string
  message: string
}

interface OrchestratorErrorRecord {
  reason?: unknown
  code?: unknown
  cause?: unknown
}

interface TransactionIdRecord {
  transactionId?: unknown
}

interface OrchestratorTransactionStateInput {
  toolName: string
  args: Record<string, unknown>
  output: unknown
  orchestrator?: LooseOptional<ToolOrchestratorApi>
}

const STALE_EVIDENCE_REASONS = new Set([
  'BASE_REVISION_MISMATCH',
  'NEED_REBASE',
  'STALE_SNAPSHOT',
])

function extractTransactionId(value: unknown): LooseOptional<string> {
  if (!value || !isObject(value)) return null
  const record = value as TransactionIdRecord
  return readStringScalar(record.transactionId)
}

function extractOrchestratorErrorReason(error: unknown, depth = 0): Nullable<string> {
  if (!error || !isObject(error) || depth > 3) return null

  const candidate = error as OrchestratorErrorRecord

  if (isNonBlankString(candidate.reason)) return candidate.reason.trim()

  if (isNonBlankString(candidate.code)) return candidate.code.trim()

  return extractOrchestratorErrorReason(candidate.cause, depth + 1)
}

function mapOrchestratorError(error: unknown): Nullable<OrchestratorErrorMapping> {
  const reason = extractOrchestratorErrorReason(error)
  if (!reason || !STALE_EVIDENCE_REASONS.has(reason)) return null

  return {
    kind: 'stale-evidence',
    route: 'need-replay',
    sourceReason: reason,
    message:
      'Orchestrator classified this as stale evidence; replay evidence before preparing or applying a new workspace transaction.',
  }
}

function describeOrchestratorStableError(error: unknown): LooseOptional<string> {
  const mapping = mapOrchestratorError(error)
  if (!mapping) return null

  return `${mapping.kind}:${mapping.route} (${mapping.sourceReason}). ${mapping.message}`
}

function updateOrchestratorTransactionState(input: OrchestratorTransactionStateInput): void {
  const orchestrator = input.orchestrator
  if (!orchestrator || orchestrator.getSnapshot().mode !== 'on') return

  if (input.toolName === 'velaros_workspace_prepare_edit') {
    const transactionId = extractTransactionId(input.output)
    if (transactionId) {
      orchestrator.bindActiveTransaction(transactionId)
    }
    return
  }

  if (input.toolName === 'velaros_workspace_amend_edit') {
    const transactionId = extractTransactionId(input.output)
    if (transactionId) {
      orchestrator.bindActiveTransaction(transactionId)
    }
    return
  }

  if (input.toolName === 'velaros_workspace_commit_edit') {
    const transactionId = extractTransactionId(input.output)
    if (transactionId) {
      orchestrator.bindActiveTransaction(transactionId)
      const output = isObject(input.output) ? input.output : null
      if (isTrue((output as Nullable<Record<string, unknown>>)?.applied)) {
        orchestrator.markTransactionApplied(transactionId)
      }
    }
    return
  }

  if (input.toolName === 'velaros_workspace_apply_edit') {
    const transactionId = extractTransactionId(input.args) ?? extractTransactionId(input.output)
    if (transactionId) {
      orchestrator.markTransactionApplied(transactionId)
    }
    return
  }

  if (input.toolName === 'velaros_workspace_rollback') {
    const transactionId = extractTransactionId(input.args) ?? extractTransactionId(input.output)
    if (transactionId) {
      orchestrator.markTransactionRolledBack(transactionId)
    }
  }
}

export { describeOrchestratorStableError, updateOrchestratorTransactionState }
export type { OrchestratorTransactionStateInput }
