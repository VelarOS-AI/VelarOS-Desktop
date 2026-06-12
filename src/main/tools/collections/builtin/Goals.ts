import { AppError } from '@velaros/core/error'
import type { ActiveContextArtifact, ActiveContextUpsertInput } from '@velaros/core/types'

import type { ActiveDirectiveType } from './ActiveDirectives'
import type { UserPlanStatus } from './Plans'

const GoalArtifactId = 'active-goal'
const MinBlockedAuditTurns = 3

type GoalStatus = 'active' | 'complete' | 'blocked'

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

function isGoalArtifact(artifact: ActiveContextArtifact): boolean {
  return artifact.kind === 'requirement' && isTrue(artifact.metadata?.goal)
}

function normalizeGoalStatus(value: unknown, artifactStatus: ActiveContextArtifact['status']): GoalStatus {
  if (value === 'complete' || value === 'blocked' || value === 'active') return value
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
  return Array.isArray(value) ? value.filter(isGoalStep) : []
}

function readGoalConstraints(value: unknown): GoalConstraint[] {
  return Array.isArray(value) ? value.filter(isGoalConstraint) : []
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

  return goals.find((artifact) => toGoalSnapshot(artifact).status === 'active') ?? goals[0] ?? null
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

export {
  assertCanBlockGoal,
  buildGoalCompletionAttemptUpsertInput,
  buildGoalStateUpsertInput,
  buildGoalTerminalUpsertInput,
  buildGoalUpsertInput,
  findCurrentGoalArtifact,
  GoalArtifactId,
  isGoalArtifact,
  MinBlockedAuditTurns,
  toGoalSnapshot,
}
export type { GoalConstraint, GoalSnapshot, GoalStatus, GoalStep }
