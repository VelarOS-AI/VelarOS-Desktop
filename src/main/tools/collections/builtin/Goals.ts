import { AppError } from '@velaros/core/error'
import type {
  ActiveContextArtifact,
  ActiveContextUpsertInput,
} from '@velaros/core/types'

import type { ActiveDirectiveType } from './ActiveDirectives'
import type { UserPlanStatus } from './Plans'

const GoalArtifactId = 'active-goal'
const MinBlockedAuditTurns = 3

type GoalStatus = 'active' | 'paused' | 'complete' | 'blocked' | 'cancelled' | 'removed'

interface GoalStep {
  id?: string
  step: string
  objective?: string
  status: UserPlanStatus
}

interface GoalConstraint {
  id?: string
  title: string
  content: string
  directiveType: ActiveDirectiveType
  sourceMessageId?: string
}

interface GoalMetadata extends Record<string, unknown> {
  goal: true
  goalStatus: GoalStatus
  tokenBudget?: number
  blockedAuditTurns: number
  createdAt: number
  terminalAt?: number
  steps?: GoalStep[]
  constraints?: GoalConstraint[]
}

interface GoalSnapshot {
  id: string
  objective: string
  status: GoalStatus
  steps: GoalStep[]
  constraints: GoalConstraint[]
  tokenBudget: Nullable<number>
  blockedAuditTurns: number
  createdAt: number
  updatedAt: number
  terminalAt: Nullable<number>
}

interface GoalStepCompletionResult {
  steps: GoalStep[]
  completedStep: GoalStep
  promotedStep: Nullable<GoalStep>
  allStepsResolved: boolean
}
function isGoalArtifact(artifact: ActiveContextArtifact): boolean {
  return artifact.kind === 'requirement' && isTrue(artifact.metadata?.goal)
}

function normalizeGoalStatus(value: unknown, artifactStatus: ActiveContextArtifact['status']): GoalStatus {
  if (
    value === 'complete' ||
    value === 'blocked' ||
    value === 'active' ||
    value === 'paused' ||
    value === 'cancelled' ||
    value === 'removed'
  ) return value
  if (artifactStatus === 'archived') return 'removed'
  return artifactStatus === 'completed' ? 'complete' : 'active'
}

function readBlockedAuditTurns(value: unknown): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(Number(value))) : 1
}

function isGoalStep(value: unknown): value is GoalStep {
  if (!isObject(value)) return false
  const candidate = value as Partial<GoalStep>
  return (
    isString(candidate.step) &&
    ['pending', 'in_progress', 'completed', 'failed', 'skipped'].includes(
      String(candidate.status)
    )
  )
}

function isGoalConstraint(value: unknown): value is GoalConstraint {
  if (!isObject(value)) return false
  const candidate = value as Partial<GoalConstraint>
  return (
    isString(candidate.title) &&
    isString(candidate.content) &&
    ['prohibition', 'preference', 'process', 'requirement', 'other'].includes(
      String(candidate.directiveType)
    )
  )
}

function readGoalSteps(value: unknown): GoalStep[] {
  return isArray(value) ? value.filter(isGoalStep) : []
}

function readGoalConstraints(value: unknown): GoalConstraint[] {
  return isArray(value) ? value.filter(isGoalConstraint) : []
}

function toGoalSnapshot(artifact: ActiveContextArtifact): GoalSnapshot {
  const metadata = artifact.metadata ?? {}
  const tokenBudget = Number.isFinite(metadata.tokenBudget)
    ? Math.max(1, Math.floor(Number(metadata.tokenBudget)))
    : null
  const terminalAt = Number.isFinite(metadata.terminalAt)
    ? Math.max(0, Math.floor(Number(metadata.terminalAt)))
    : null

  return {
    id: artifact.id,
    objective: artifact.content,
    status: normalizeGoalStatus(metadata.goalStatus, artifact.status),
    steps: readGoalSteps(metadata.steps),
    constraints: readGoalConstraints(metadata.constraints),
    tokenBudget,
    blockedAuditTurns: readBlockedAuditTurns(metadata.blockedAuditTurns),
    createdAt: artifact.createdAt,
    updatedAt: artifact.updatedAt,
    terminalAt,
  }
}

function findCurrentGoalArtifact(
  artifacts: readonly ActiveContextArtifact[]
): Nullable<ActiveContextArtifact> {
  const goals = artifacts
    .filter(isGoalArtifact)
    .filter((artifact) => artifact.status !== 'archived')
    .sort((left, right) => right.updatedAt - left.updatedAt)

  return toNullable(
    goals.find((artifact) => {
      const status = toGoalSnapshot(artifact).status
      return status === 'active' || status === 'paused'
    }) ?? goals[0]
  )
}

function buildGoalUpsertInput(input: {
  objective: string
  tokenBudget?: number
  steps?: GoalStep[]
  constraints?: GoalConstraint[]
  now: number
}): ActiveContextUpsertInput {
  const metadata: GoalMetadata = {
    goal: true,
    goalStatus: 'active',
    tokenBudget: input.tokenBudget,
    blockedAuditTurns: 1,
    createdAt: input.now,
    steps: input.steps ?? [],
    constraints: input.constraints ?? [],
  }

  return {
    id: GoalArtifactId,
    kind: 'requirement',
    scope: 'session',
    status: 'active',
    title: '当前目标',
    content: input.objective,
    metadata,
  }
}

function buildGoalStateUpsertInput(input: {
  artifact: ActiveContextArtifact
  objective?: string
  steps?: GoalStep[]
  constraints?: GoalConstraint[]
}): ActiveContextUpsertInput {
  const previous = toGoalSnapshot(input.artifact)
  return {
    id: input.artifact.id,
    kind: 'requirement',
    scope: input.artifact.scope,
    status: 'active',
    workspaceRoot: input.artifact.workspaceRoot,
    title: input.artifact.title,
    content: input.objective?.trim() || input.artifact.content,
    sourceMessageId: input.artifact.sourceMessageId,
    metadata: {
      ...(input.artifact.metadata ?? {}),
      goal: true,
      goalStatus: 'active',
      blockedAuditTurns: previous.blockedAuditTurns,
      steps: input.steps ?? previous.steps,
      constraints: input.constraints ?? previous.constraints,
    },
  }
}

function completeGoalStep(
  steps: readonly GoalStep[],
  stepRef: string | number
): GoalStepCompletionResult {
  if (steps.isEmpty) {
    throw new AppError('VALIDATION', 'Active goal has no steps to complete.')
  }

  const index = findGoalStepIndex(steps, stepRef)
  if (index < 0) {
    // 可操作错误:列出当前有效步骤(1-based 序号+标题+状态),让模型不必瞎猜 id。
    throw new AppError(
      'VALIDATION',
      `No goal step matches "${String(stepRef)}"。用 1-based 序号或精确标题引用(步骤通常没有 id,别自造 id)。当前目标步骤:${describeGoalStepRefs(steps)}`
    )
  }

  const currentStep = steps[index]!
  if (!isCompletableGoalStepStatus(currentStep.status)) {
    throw new AppError(
      'VALIDATION',
      `Step "${currentStep.step}" is ${currentStep.status}; complete_step requires pending, in_progress, or completed.`
    )
  }

  const nextSteps = steps.map((step) => ({ ...step }))
  const completedStep = {
    ...nextSteps[index]!,
    status: 'completed' as const,
  }
  nextSteps[index] = completedStep

  let promotedStep: Nullable<GoalStep> = null
  if (!nextSteps.some((step) => step.status === 'in_progress')) {
    const promotedIndex = findNextPendingStepIndex(nextSteps, index)
    if (promotedIndex >= 0) {
      promotedStep = {
        ...nextSteps[promotedIndex]!,
        status: 'in_progress' as const,
      }
      nextSteps[promotedIndex] = promotedStep
    }
  }

  return {
    steps: nextSteps,
    completedStep,
    promotedStep,
    allStepsResolved: nextSteps.every((step) => isResolvedGoalStep(step)),
  }
}

function isCompletableGoalStepStatus(status: UserPlanStatus): boolean {
  return status === 'pending' || status === 'in_progress' || status === 'completed'
}

/** 把目标步骤格式化成可引用清单:"1. 标题[id][状态]; …",供匹配失败时回给模型自纠。 */
function describeGoalStepRefs(steps: readonly GoalStep[]): string {
  return steps
    .map((step, index) => `${index + 1}. ${step.step}${step.id ? ` (id:${step.id})` : ''} [${step.status}]`)
    .join('; ')
}
function findGoalStepIndex(steps: readonly GoalStep[], stepRef: string | number): number {
  if (isNumber(stepRef) && Number.isInteger(stepRef)) {
    const index = stepRef - 1
    return index >= 0 && index < steps.length ? index : -1
  }

  const raw = String(stepRef).trim()
  const parsedIndex = /^[1-9]\d*$/u.test(raw) ? Number(raw) - 1 : -1
  if (parsedIndex >= 0 && parsedIndex < steps.length) return parsedIndex

  const normalized = normalizeGoalStepMatch(raw)
  return steps.findIndex((step) =>
    [step.id, step.step].some((value) => normalizeGoalStepMatch(value) === normalized)
  )
}

function findNextPendingStepIndex(steps: readonly GoalStep[], completedIndex: number): number {
  const afterCompleted = steps.findIndex(
    (step, index) => index > completedIndex && step.status === 'pending'
  )
  if (afterCompleted >= 0) return afterCompleted
  return steps.findIndex((step) => step.status === 'pending')
}

function normalizeGoalStepMatch(value: LooseOptional<string>): string {
  return value?.trim().replace(/\s+/gu, ' ').toLowerCase() ?? ''
}

function isResolvedGoalStep(step: GoalStep): boolean {
  return step.status === 'completed' || step.status === 'skipped'
}

function buildGoalTerminalUpsertInput(input: {
  artifact: ActiveContextArtifact
  status: Exclude<GoalStatus, 'active'>
  now: number
}): ActiveContextUpsertInput {
  const previous = toGoalSnapshot(input.artifact)
  return {
    id: input.artifact.id,
    kind: 'requirement',
    scope: input.artifact.scope,
    status: 'completed',
    workspaceRoot: input.artifact.workspaceRoot,
    title: input.artifact.title,
    content: input.artifact.content,
    sourceMessageId: input.artifact.sourceMessageId,
    metadata: {
      ...(input.artifact.metadata ?? {}),
      goal: true,
      goalStatus: input.status,
      blockedAuditTurns: previous.blockedAuditTurns,
      terminalAt: input.now,
    },
  }
}

function buildGoalCompletionAttemptUpsertInput(
  artifact: ActiveContextArtifact
): ActiveContextUpsertInput {
  const previous = toGoalSnapshot(artifact)
  return {
    id: artifact.id,
    kind: 'requirement',
    scope: artifact.scope,
    status: 'active',
    workspaceRoot: artifact.workspaceRoot,
    title: artifact.title,
    content: artifact.content,
    sourceMessageId: artifact.sourceMessageId,
    metadata: {
      ...(artifact.metadata ?? {}),
      goal: true,
      goalStatus: 'active',
      blockedAuditTurns: previous.blockedAuditTurns + 1,
    },
  }
}

function assertCanBlockGoal(goal: GoalSnapshot): void {
  if (goal.blockedAuditTurns >= MinBlockedAuditTurns) return

  throw new AppError(
    'VALIDATION',
    `Blocked audit requires at least ${MinBlockedAuditTurns} consecutive goal turns before marking blocked. Current audit count: ${goal.blockedAuditTurns}.`
  )
}

function assertGoalCanComplete(goal: GoalSnapshot): void {
  const unresolvedSteps = goal.steps.filter((step) => !isResolvedGoalStep(step))
  if (unresolvedSteps.isEmpty) return

  const labels = unresolvedSteps
    .slice(0, 4)
    .map((step) => `${step.id || step.step}: ${step.status}`)
    .join(', ')
  throw new AppError(
    'VALIDATION',
    `Cannot complete goal with unresolved goal steps. Use complete_step, skip, or update failed steps first: ${labels}.`
  )
}

export {
  assertCanBlockGoal,
  assertGoalCanComplete,
  buildGoalCompletionAttemptUpsertInput,
  buildGoalStateUpsertInput,
  buildGoalTerminalUpsertInput,
  buildGoalUpsertInput,
  completeGoalStep,
  findCurrentGoalArtifact,
  GoalArtifactId,
  isGoalArtifact,
  MinBlockedAuditTurns,
  toGoalSnapshot,
}
export type {
  GoalConstraint,
  GoalSnapshot,
  GoalStatus,
  GoalStep,
}
