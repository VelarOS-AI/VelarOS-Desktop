import type {
  SelfIterationRunRecord,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetRuntimeSnapshot,
} from '@shared/types'
import type { ChatRunStatus } from '../../hooks/chat'
import {
  formatVerificationEvidenceForPrompt,
  type SelfIterationVerificationEvidence,
} from './selfIterationVerification'
import { formatTargetRuntimeSnapshotForPrompt } from './selfIterationRuntimeSnapshot'
import { SELF_ITERATION_PROMOTION_INTENT_INSTRUCTION } from './selfIterationPromotionIntent'

export type SelfIterationSupervisorLoopStatus = 'waiting-run' | 'completed' | 'stopped' | 'failed'

export type SelfIterationSupervisorLoopDecision =
  | { kind: 'wait'; reason: string }
  | { kind: 'dispatch-next'; reason: string; nextRound: number }
  | { kind: 'complete'; reason: string }
  | { kind: 'fail'; reason: string }

export interface SelfIterationSupervisorLoopPlan {
  version: 1
  sessionId: string
  runId: string
  workspaceRoot: string
  objective: string
  maxRounds: number
  dispatchedRounds: number
  status: SelfIterationSupervisorLoopStatus
  startedAt: number
  updatedAt: number
  lastDispatchAt: number
  lastVerificationTraceId: string | null
  stopReason: string | null
}

export interface SelfIterationSupervisorContinuationPromptInput {
  run: SelfIterationRunRecord
  objective: string
  workspaceRoot: string | null
  nextRound: number
  maxRounds: number
  resumeBrief: string | null
  latestVerification: SelfIterationVerificationEvidence | null
  latestVerificationFailed: boolean
  targetDiagnostic: SelfIterationTargetDiagnostic | null
  targetRuntimeSnapshot: SelfIterationTargetRuntimeSnapshot | null
}

interface SelfIterationSupervisorLoopStorage {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

interface EvaluateSelfIterationSupervisorLoopInput {
  plan: SelfIterationSupervisorLoopPlan | null
  runtimeStatus: ChatRunStatus
  isStreaming: boolean
  isBusy: boolean
  latestVerification: SelfIterationVerificationEvidence | null
  latestVerificationFailed: boolean
  modelCompletionRequested: boolean
  autoRepairStatus: string | null
  now: number
}

const STORAGE_KEY = 'velaros.selfIteration.supervisorLoop.v1'
const DEFAULT_MAX_ROUNDS = 4
const MIN_MAX_ROUNDS = 1
const MAX_MAX_ROUNDS = 8
const DISPATCH_GRACE_MS = 2_500
const ACTIVE_STATUSES = new Set<SelfIterationSupervisorLoopStatus>(['waiting-run'])
const AUTO_REPAIR_BUSY_STATUSES = new Set(['armed', 'repairing'])

function getLocalStorage(): SelfIterationSupervisorLoopStorage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage
    }
    if (typeof localStorage !== 'undefined') {
      return localStorage
    }
  } catch {
    return null
  }

  return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readStatus(value: unknown): SelfIterationSupervisorLoopStatus | null {
  return value === 'waiting-run' ||
    value === 'completed' ||
    value === 'stopped' ||
    value === 'failed'
    ? value
    : null
}

export function normalizeSelfIterationLoopMaxRounds(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  const finite = Number.isFinite(parsed) ? Math.round(parsed) : DEFAULT_MAX_ROUNDS

  return Math.min(MAX_MAX_ROUNDS, Math.max(MIN_MAX_ROUNDS, finite))
}

export function isSelfIterationSupervisorLoopActive(
  plan: SelfIterationSupervisorLoopPlan | null
): boolean {
  return plan ? ACTIVE_STATUSES.has(plan.status) : false
}

export function createSelfIterationSupervisorLoopPlan(input: {
  sessionId: string
  runId: string
  workspaceRoot: string
  objective: string
  maxRounds: number
  now: number
}): SelfIterationSupervisorLoopPlan {
  return {
    version: 1,
    sessionId: input.sessionId,
    runId: input.runId,
    workspaceRoot: input.workspaceRoot,
    objective: input.objective,
    maxRounds: normalizeSelfIterationLoopMaxRounds(input.maxRounds),
    dispatchedRounds: 0,
    status: 'waiting-run',
    startedAt: input.now,
    updatedAt: input.now,
    lastDispatchAt: 0,
    lastVerificationTraceId: null,
    stopReason: null,
  }
}

export function markSelfIterationSupervisorLoopDispatched(
  plan: SelfIterationSupervisorLoopPlan,
  input: {
    now: number
    dispatchedRounds?: number
    lastVerificationTraceId?: string | null
  }
): SelfIterationSupervisorLoopPlan {
  return {
    ...plan,
    status: 'waiting-run',
    dispatchedRounds: input.dispatchedRounds ?? Math.min(plan.maxRounds, plan.dispatchedRounds + 1),
    updatedAt: input.now,
    lastDispatchAt: input.now,
    lastVerificationTraceId:
      input.lastVerificationTraceId === undefined
        ? plan.lastVerificationTraceId
        : input.lastVerificationTraceId,
    stopReason: null,
  }
}

export function finishSelfIterationSupervisorLoop(
  plan: SelfIterationSupervisorLoopPlan,
  status: Exclude<SelfIterationSupervisorLoopStatus, 'waiting-run'>,
  reason: string,
  now: number,
  latestVerificationTraceId?: string | null
): SelfIterationSupervisorLoopPlan {
  return {
    ...plan,
    status,
    updatedAt: now,
    lastVerificationTraceId:
      latestVerificationTraceId === undefined
        ? plan.lastVerificationTraceId
        : latestVerificationTraceId,
    stopReason: reason,
  }
}

export function readSelfIterationSupervisorLoopPlan(
  storage = getLocalStorage()
): SelfIterationSupervisorLoopPlan | null {
  if (!storage) {
    return null
  }

  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) {
      return null
    }

    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed) || parsed.version !== 1) {
      return null
    }

    const sessionId = readString(parsed.sessionId)
    const runId = readString(parsed.runId)
    const workspaceRoot = readString(parsed.workspaceRoot)
    const objective = readString(parsed.objective)
    const status = readStatus(parsed.status)
    const startedAt = readNumber(parsed.startedAt)
    const updatedAt = readNumber(parsed.updatedAt)
    const lastDispatchAt = readNumber(parsed.lastDispatchAt)

    if (
      !sessionId ||
      !runId ||
      !workspaceRoot ||
      !objective ||
      !status ||
      startedAt === null ||
      updatedAt === null ||
      lastDispatchAt === null
    ) {
      return null
    }

    return {
      version: 1,
      sessionId,
      runId,
      workspaceRoot,
      objective,
      maxRounds: normalizeSelfIterationLoopMaxRounds(parsed.maxRounds),
      dispatchedRounds: Math.max(0, Math.round(readNumber(parsed.dispatchedRounds) ?? 0)),
      status,
      startedAt,
      updatedAt,
      lastDispatchAt,
      lastVerificationTraceId: readString(parsed.lastVerificationTraceId),
      stopReason: readString(parsed.stopReason),
    }
  } catch {
    return null
  }
}

export function saveSelfIterationSupervisorLoopPlan(
  plan: SelfIterationSupervisorLoopPlan,
  storage = getLocalStorage()
): void {
  storage?.setItem(STORAGE_KEY, JSON.stringify(plan))
}

export function clearSelfIterationSupervisorLoopPlan(storage = getLocalStorage()): void {
  storage?.removeItem(STORAGE_KEY)
}

export function hasSelfIterationRuntimeSettled(status: ChatRunStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'max-steps'
}

export function evaluateSelfIterationSupervisorLoop({
  plan,
  runtimeStatus,
  isStreaming,
  isBusy,
  latestVerification,
  latestVerificationFailed,
  modelCompletionRequested,
  autoRepairStatus,
  now,
}: EvaluateSelfIterationSupervisorLoopInput): SelfIterationSupervisorLoopDecision {
  if (!plan || !isSelfIterationSupervisorLoopActive(plan)) {
    return { kind: 'wait', reason: 'No active supervisor loop.' }
  }
  const activePlan = plan

  if (isStreaming || isBusy || !hasSelfIterationRuntimeSettled(runtimeStatus)) {
    return { kind: 'wait', reason: 'The chat runtime is still active.' }
  }

  if (now - activePlan.lastDispatchAt < DISPATCH_GRACE_MS) {
    return { kind: 'wait', reason: 'Waiting for the dispatched prompt to enter the runtime.' }
  }

  if (autoRepairStatus && AUTO_REPAIR_BUSY_STATUSES.has(autoRepairStatus)) {
    return { kind: 'wait', reason: 'A bounded repair pass is still active.' }
  }

  const hasFreshVerification =
    !!latestVerification &&
    latestVerification.timestamp >= activePlan.lastDispatchAt &&
    latestVerification.traceId !== activePlan.lastVerificationTraceId

  if (hasFreshVerification && !latestVerificationFailed) {
    if (modelCompletionRequested) {
      return {
        kind: 'complete',
        reason: 'Model requested completion after fresh verification passed.',
      }
    }
  }

  const nextRound = activePlan.dispatchedRounds + 1
  if (nextRound > activePlan.maxRounds) {
    if (hasFreshVerification && !latestVerificationFailed) {
      return {
        kind: 'complete',
        reason: 'Loop budget reached with passing verification.',
      }
    }

    return {
      kind: 'fail',
      reason: hasFreshVerification
        ? 'Loop budget exhausted with a failed verification.'
        : 'Loop budget exhausted without fresh verification evidence.',
    }
  }

  if (hasFreshVerification && latestVerificationFailed) {
    return {
      kind: 'dispatch-next',
      nextRound,
      reason: 'Fresh verification failed; dispatching the next supervised round.',
    }
  }

  if (hasFreshVerification && !latestVerificationFailed) {
    return {
      kind: 'dispatch-next',
      nextRound,
      reason:
        'Fresh verification passed, but the model did not request completion; dispatching the next supervised round within budget.',
    }
  }

  return {
    kind: 'dispatch-next',
    nextRound,
    reason: 'No fresh verification was captured; dispatching a round that must verify explicitly.',
  }
}

export function buildSelfIterationSupervisorContinuationPrompt(
  input: SelfIterationSupervisorContinuationPromptInput
): string {
  return [
    '[Self Lab / supervised multi-round continuation]',
    `Run ledger: ${input.run.id}`,
    `Source workspace: ${input.workspaceRoot ?? input.run.workspaceRoot}`,
    `Active target workspace: ${
      input.targetDiagnostic?.target.workspace?.targetRoot ?? 'unavailable'
    }`,
    `Target branch: ${input.targetDiagnostic?.target.workspace?.branchName ?? 'unavailable'}`,
    `Latest user instruction (highest priority): ${input.objective}`,
    `Objective: ${input.objective}`,
    `Round: ${input.nextRound}/${input.maxRounds}`,
    '',
    'Supervisor contract:',
    '1. Resume from the persisted ledger and inspect the current git diff before editing.',
    '2. Do not touch model routing files or OpenRouter/model selection code; another process is working there.',
    '3. Continue the smallest useful next step; do not create a branch/worktree merely to inspect.',
    '4. When an edit is needed, create or switch to a focused self-iteration branch/worktree before changing source code.',
    '5. If verification failed, fix the concrete cause shown below. If no verification was captured, run bun run check before concluding.',
    '6. Restart the runtime target after code changes when fresh-start behavior matters, but keep the control window alive.',
    '7. Treat the round count as a maximum, not a target. If the objective is complete before the budget is exhausted, request completion with the promotion intent line after verification.',
    '8. Write non-project scratch files, temporary reports, and generated documents to the session workspace when using tools that support cwd.',
    '9. Stop for confirmation before destructive commands or irreversible git operations.',
    '10. Use the promotion intent line only when branch changes should be promoted and the control app should restart.',
    SELF_ITERATION_PROMOTION_INTENT_INSTRUCTION,
    '',
    input.resumeBrief
      ? `Ledger resume brief:\n${input.resumeBrief}`
      : 'Ledger resume brief: unavailable',
    '',
    input.latestVerification
      ? formatVerificationEvidenceForPrompt(input.latestVerification)
      : 'Verification evidence: unavailable',
    '',
    input.latestVerificationFailed
      ? 'Latest verification assessment: failed and must be repaired or explained.'
      : 'Latest verification assessment: no failed verification is currently active.',
    '',
    input.targetDiagnostic
      ? `Runtime target diagnostic:\n${input.targetDiagnostic.resumePrompt}`
      : 'Runtime target diagnostic: unavailable',
    '',
    formatTargetRuntimeSnapshotForPrompt(input.targetRuntimeSnapshot),
  ].join('\n')
}
