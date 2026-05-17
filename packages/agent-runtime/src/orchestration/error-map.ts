export type OrchestratorStableErrorKind = 'stale-evidence'

export interface OrchestratorErrorMapping {
  kind: OrchestratorStableErrorKind
  route: 'need-replay'
  sourceReason: string
  message: string
}

const STALE_EVIDENCE_REASONS = new Set(['BASE_REVISION_MISMATCH', 'NEED_REBASE', 'STALE_SNAPSHOT'])

export function mapOrchestratorError(error: unknown): Nullable<OrchestratorErrorMapping> {
  const reason = extractReason(error)
  if (!reason || !STALE_EVIDENCE_REASONS.has(reason)) {
    return null
  }

  return {
    kind: 'stale-evidence',
    route: 'need-replay',
    sourceReason: reason,
    message:
      'Orchestrator classified this as stale evidence; replay evidence before preparing or applying a new workspace transaction.',
  }
}

function extractReason(error: unknown, depth = 0): Nullable<string> {
  if (!error || typeof error !== 'object' || depth > 3) {
    return null
  }

  const candidate = error as {
    reason?: unknown
    code?: unknown
    cause?: unknown
  }

  if (typeof candidate.reason === 'string' && candidate.reason.trim()) {
    return candidate.reason.trim()
  }

  if (typeof candidate.code === 'string' && candidate.code.trim()) {
    return candidate.code.trim()
  }

  return extractReason(candidate.cause, depth + 1)
}
