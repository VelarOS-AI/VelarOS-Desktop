import type {
  SelfIterationRunRecord,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetRuntimeSnapshot,
} from '@shared/types'
import type { ChatRunStatus } from '@hooks/chat'
import {
  buildSelfIterationProjectGuidancePrompt,
  SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND,
} from '@utils/selfIteration/selfIterationProjectGuidance.utils'
import { SELF_ITERATION_PROMOTION_INTENT_INSTRUCTION } from '@/features/devConsole/selfIteration/selfIterationPromotionIntent'
import { formatTargetRuntimeSnapshotForPrompt } from '@/features/devConsole/selfIteration/selfIterationRuntimeSnapshot'
import {
  formatVerificationEvidenceForPrompt,
  type SelfIterationVerificationEvidence,
} from '@/features/devConsole/selfIteration/selfIterationVerification'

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
  lastVerificationTraceId: Nullable<string>
  stopReason: Nullable<string>
}

export interface SelfIterationSupervisorContinuationPromptInput {
  run: SelfIterationRunRecord
  objective: string
  workspaceRoot: Nullable<string>
  nextRound: number
  maxRounds: number
  resumeBrief: Nullable<string>
  latestVerification: Nullable<SelfIterationVerificationEvidence>
  latestVerificationFailed: boolean
  targetDiagnostic: Nullable<SelfIterationTargetDiagnostic>
  targetRuntimeSnapshot: Nullable<SelfIterationTargetRuntimeSnapshot>
}

interface SelfIterationSupervisorLoopStorage {
  getItem: (key: string) => Nullable<string>
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

interface EvaluateSelfIterationSupervisorLoopInput {
  plan: Nullable<SelfIterationSupervisorLoopPlan>
  runtimeStatus: ChatRunStatus
  isStreaming: boolean
  isBusy: boolean
  latestVerification: Nullable<SelfIterationVerificationEvidence>
  latestVerificationFailed: boolean
  modelCompletionRequested: boolean
  autoRepairStatus: Nullable<string>
  now: number
}

const STORAGE_KEY = 'velaros.selfIteration.supervisorLoop.v1'
const log = Log.tag('self-iteration-supervisor-loop')
const DEFAULT_MAX_ROUNDS = 4
const MIN_MAX_ROUNDS = 1
const MAX_MAX_ROUNDS = 8
const DISPATCH_GRACE_MS = 2_500
const ACTIVE_STATUSES = new Set<SelfIterationSupervisorLoopStatus>(['waiting-run'])
function isAutoRepairBlockingSupervisorLoop(input: {
  autoRepairStatus: Nullable<string>
  hasFreshVerification: boolean
  latestVerificationFailed: boolean
}): boolean {
  if (input.autoRepairStatus === 'repairing') {
    return true
  }

  return (
    input.autoRepairStatus === 'armed' &&
    input.hasFreshVerification &&
    input.latestVerificationFailed
  )
}

function getLocalStorage(): Nullable<SelfIterationSupervisorLoopStorage> {
  try {
    return window.localStorage
  } catch (error) {
    log.warn('监督循环无法访问 localStorage', { error })
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value != null
}

function readString(value: unknown): Nullable<string> {
  return typeof value === 'string' && value.trim() ? value : null
}

function readNumber(value: unknown): Nullable<number> {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readStatus(value: unknown): Nullable<SelfIterationSupervisorLoopStatus> {
  return value === 'waiting-run' ||
    value === 'completed' ||
    value === 'stopped' ||
    value === 'failed'
    ? value
    : null
}

export function normalizeSelfIterationLoopMaxRounds(value: unknown): number {
  const parsed = typeof value === 'number' ? value : +(value as string | boolean)
  const finite = Number.isFinite(parsed) ? Math.round(parsed) : DEFAULT_MAX_ROUNDS

  return Math.min(MAX_MAX_ROUNDS, Math.max(MIN_MAX_ROUNDS, finite))
}

export function isSelfIterationSupervisorLoopActive(
  plan: Nullable<SelfIterationSupervisorLoopPlan>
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
    lastVerificationTraceId?: LooseOptional<string>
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
  latestVerificationTraceId?: LooseOptional<string>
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
): Nullable<SelfIterationSupervisorLoopPlan> {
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
      startedAt == null ||
      updatedAt == null ||
      lastDispatchAt == null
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
  } catch (error) {
    log.warn('监督循环计划读取失败', { error })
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

  const hasFreshVerification =
    !!latestVerification &&
    latestVerification.timestamp >= activePlan.lastDispatchAt &&
    latestVerification.traceId !== activePlan.lastVerificationTraceId

  if (
    isAutoRepairBlockingSupervisorLoop({
      autoRepairStatus,
      hasFreshVerification,
      latestVerificationFailed,
    })
  ) {
    return { kind: 'wait', reason: 'A bounded repair pass is still active.' }
  }

  if (hasFreshVerification && !latestVerificationFailed && modelCompletionRequested) {
      return {
        kind: 'complete',
        reason: 'Model requested completion after fresh verification passed.',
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
    '[Self Lab / 受监督多轮续接]',
    `运行账本：${input.run.id}`,
    `源工作区：${input.workspaceRoot ?? input.run.workspaceRoot}`,
    `当前分身工作区：${
      input.targetDiagnostic?.target.workspace?.targetRoot ?? '尚未启动'
    }`,
    `当前分身分支：${input.targetDiagnostic?.target.workspace?.branchName ?? '尚未启动'}`,
    `最新用户指令（最高优先级）：${input.objective}`,
    `目标：${input.objective}`,
    `轮次：${input.nextRound}/${input.maxRounds}`,
    '',
    buildSelfIterationProjectGuidancePrompt('zh-CN'),
    '',
    '监督契约：',
    '1. 从持久化账本续接，编辑前先检查当前 git diff。',
    '2. 不要触碰模型路由、OpenRouter 或模型选择代码，除非用户本轮明确要求。',
    '3. 继续最小有用下一步；保持当前 dev session 的隔离 worktree 分支，不要直接写稳定源工作区。',
    '4. 需要分身验证、冷启动复现或隔离执行时，才调用 start_self_iteration_target，默认 useWorktree=true。',
    '5. 如果分身工具尚未开放，先用 enable_tool_categories 申请 system-control 和 workspace-execute；分身启动后，用 chat_with_self_iteration_target 生成开发者批准卡片，等我批准后再把验证问题发给分身并等待回传结果。',
    `6. 如果下面的验证失败，修复具体原因；如果没有捕获验证，收尾前运行 ${SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND} 完整架构测试。`,
    '7. 代码改动影响冷启动、页面布局或运行时状态时，再 inspect_self_iteration_target 采集截图、DOM、console 和日志证据。',
    '8. 轮次数是上限，不是目标；目标完成且验证通过后，用 promotion intent 行请求收尾。若 main/preload/shared/启动配置或冷启动行为改动需要宿主重启，在 intent 中设置 requiresHostRestart=true。',
    '9. 改动影响行为、架构、提示词、验证策略或长期约束时，同步更新对应文档。',
    '10. 非项目草稿、临时报告和生成文档写到 session 工区。',
    '11. 破坏性命令或不可逆 Git 操作前必须请求确认。',
    SELF_ITERATION_PROMOTION_INTENT_INSTRUCTION,
    '',
    input.resumeBrief
      ? `账本续接摘要：\n${input.resumeBrief}`
      : '账本续接摘要：不可用',
    '',
    input.latestVerification
      ? formatVerificationEvidenceForPrompt(input.latestVerification)
      : '验证证据：不可用',
    '',
    input.latestVerificationFailed
      ? '最近验证评估：失败，必须修复或解释。'
      : '最近验证评估：当前没有活跃的失败验证。',
    '',
    input.targetDiagnostic
      ? `分身运行诊断：\n${input.targetDiagnostic.resumePrompt}`
      : '分身运行诊断：尚未启动。需要时由你按需调用 start_self_iteration_target。',
    '',
    formatTargetRuntimeSnapshotForPrompt(input.targetRuntimeSnapshot),
  ].join('\n')
}
