import { AppError } from '@velaros/core/error'
import type {
  ActiveContextArtifact,
  ActiveContextUpsertInput,
  ChatContextEvidenceRecord,
} from '@velaros/core/types'

import type { ActiveDirectiveType } from './ActiveDirectives'
import type { UserPlanStatus } from './Plans'

const GoalArtifactId = 'active-goal'
const MinBlockedAuditTurns = 3
const CommandSegmentSeparators = ['&&', '||', ';', '|', '\n'] as const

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

interface GoalStepCompletionResult {
  steps: GoalStep[]
  completedStep: GoalStep
  promotedStep: Nullable<GoalStep>
  allStepsResolved: boolean
}

type GoalStepEvidenceKind = 'verification' | 'command' | 'diff' | 'manual'
type GoalStepHostEvidenceStatus = 'not-requested' | 'verified' | 'not-verifiable' | 'unverified'

interface GoalStepEvidenceClaim {
  kind: GoalStepEvidenceKind
  summary: string
  command?: string
  paths?: string[]
}

interface GoalStepHostEvidenceMatch {
  id: string
  kind: ChatContextEvidenceRecord['kind']
  toolName: string
  createdAt: number
  summary: string
  path: Nullable<string>
}

interface GoalStepHostEvidenceReceipt {
  kind: GoalStepEvidenceKind
  summary: string
  hostVerifiable: boolean
  hostVerified: boolean
  matchedEvidence: GoalStepHostEvidenceMatch[]
}

interface GoalStepHostEvidenceResult {
  status: GoalStepHostEvidenceStatus
  verifiedCount: number
  receipts: GoalStepHostEvidenceReceipt[]
  matchedEvidence: GoalStepHostEvidenceMatch[]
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

  return toNullable(goals.find((artifact) => toGoalSnapshot(artifact).status === 'active') ?? goals[0])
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
    throw new AppError('VALIDATION', `No goal step matches "${String(stepRef)}".`)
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

function resolveGoalStepHostEvidence(input: {
  claims?: readonly GoalStepEvidenceClaim[]
  evidenceLedger?: readonly ChatContextEvidenceRecord[]
  runtimeEvidence?: readonly ChatContextEvidenceRecord[]
}): GoalStepHostEvidenceResult {
  const claims = input.claims ?? []
  if (claims.isEmpty) {
    return {
      status: 'not-requested',
      verifiedCount: 0,
      receipts: [],
      matchedEvidence: [],
    }
  }

  const hostEvidence = collectGoalStepHostEvidence(input.evidenceLedger, input.runtimeEvidence)
  const receipts = claims.map((claim) => {
    const hostVerifiable = isHostVerifiableGoalEvidenceClaim(claim)
    const matchedEvidence = hostVerifiable
      ? findHostEvidenceMatches(claim, hostEvidence)
      : []

    return {
      kind: claim.kind,
      summary: claim.summary,
      hostVerifiable,
      hostVerified: hostVerifiable && !matchedEvidence.isEmpty,
      matchedEvidence,
    }
  })
  const hostVerifiableReceipts = receipts.filter((receipt) => receipt.hostVerifiable)
  const unverified = hostVerifiableReceipts.some((receipt) => !receipt.hostVerified)
  const matchedEvidence = dedupeHostEvidenceMatches(
    receipts.flatMap((receipt) => receipt.matchedEvidence)
  )

  return {
    status: hostVerifiableReceipts.isEmpty
      ? 'not-verifiable'
      : unverified
        ? 'unverified'
        : 'verified',
    verifiedCount: matchedEvidence.length,
    receipts,
    matchedEvidence,
  }
}

function assertGoalStepHostEvidenceVerified(result: GoalStepHostEvidenceResult): void {
  if (result.status !== 'unverified') return

  const missing = result.receipts
    .filter((receipt) => receipt.hostVerifiable && !receipt.hostVerified)
    .map((receipt) => `${receipt.kind}: ${receipt.summary}`)
    .join('; ')

  throw new AppError(
    'VALIDATION',
    `complete_step evidence is not backed by host-observed evidence: ${missing || 'unknown claim'}`
  )
}

function assertGoalStepVerificationAfterDiffEvidence(result: GoalStepHostEvidenceResult): void {
  const latestDiffEvidenceAt = Math.max(
    ...result.receipts
      .filter((receipt) => receipt.kind === 'diff')
      .flatMap((receipt) => receipt.matchedEvidence)
      .map((match) => match.createdAt),
    -Infinity
  )
  if (!Number.isFinite(latestDiffEvidenceAt)) return

  const staleVerification = result.receipts.find((receipt) => {
    if (receipt.kind !== 'verification' && receipt.kind !== 'command') return false
    if (!receipt.hostVerified) return false

    return receipt.matchedEvidence.every((match) => match.createdAt <= latestDiffEvidenceAt)
  })
  if (!staleVerification) return

  throw new AppError(
    'VALIDATION',
    `complete_step verification evidence must be recorded after claimed diff evidence: ${staleVerification.kind}: ${staleVerification.summary}`
  )
}

function isHostVerifiableGoalEvidenceClaim(claim: GoalStepEvidenceClaim): boolean {
  switch (claim.kind) {
    case 'manual':
      return false
    case 'diff':
      return !claim.paths?.isEmpty
    case 'verification':
    case 'command':
      return !!claim.command?.trim()
  }
}

function findHostEvidenceMatches(
  claim: GoalStepEvidenceClaim,
  hostEvidence: readonly ChatContextEvidenceRecord[]
): GoalStepHostEvidenceMatch[] {
  if (claim.kind === 'diff') {
    return findDiffEvidenceMatches(claim, hostEvidence)
  }

  const command = claim.command?.trim()
  if (!command) return []

  return hostEvidence
    .filter(
      (record) =>
        isFreshGoalStepHostEvidence(record) &&
        isSuccessfulCommandEvidence(record) &&
        [record.summary, record.excerpt]
          .filter(isString)
          .some((value) => commandMatches(command, value))
    )
    .map(toHostEvidenceMatch)
}

function findDiffEvidenceMatches(
  claim: GoalStepEvidenceClaim,
  hostEvidence: readonly ChatContextEvidenceRecord[]
): GoalStepHostEvidenceMatch[] {
  const paths = claim.paths?.map(normalizeEvidencePath).filter(isPresent) ?? []
  if (paths.isEmpty) return []

  const matches: GoalStepHostEvidenceMatch[] = []
  for (const path of paths) {
    const match = hostEvidence.find(
      (record) =>
        isFreshGoalStepHostEvidence(record) &&
        record.kind === 'file-change' &&
        normalizeEvidencePath(record.path) === path
    )
    if (!match) return []
    matches.push(toHostEvidenceMatch(match))
  }

  return matches
}

function collectGoalStepHostEvidence(
  evidenceLedger: LooseOptional<readonly ChatContextEvidenceRecord[]>,
  runtimeEvidence: LooseOptional<readonly ChatContextEvidenceRecord[]>
): ChatContextEvidenceRecord[] {
  const byId = new Map<string, ChatContextEvidenceRecord>()
  for (const record of evidenceLedger ?? []) {
    byId.set(record.id, record)
  }
  for (const record of runtimeEvidence ?? []) {
    byId.set(record.id, record)
  }
  return [...byId.values()]
}

function isFreshGoalStepHostEvidence(record: ChatContextEvidenceRecord): boolean {
  if (record.freshness === 'stale') return false
  return record.lifecycle !== 'stale' && record.lifecycle !== 'reread-required'
}

function isSuccessfulCommandEvidence(record: ChatContextEvidenceRecord): boolean {
  if (record.kind !== 'command-output' && record.kind !== 'verification') return false

  const status = String(record.metadata?.status ?? '').toLowerCase()
  if (status === 'failed' || status === 'timed-out' || status === 'aborted') return false
  if (status.startsWith('exit ') && status !== 'exit 0') return false

  return true
}

function commandMatches(cited: string, ran: string): boolean {
  const citedSegments = commandSegments(cited)
  if (citedSegments.isEmpty) return false

  const ranSegments = commandSegments(ran)
  return citedSegments.every((segment) =>
    ranSegments.some((ranSegment) => commandSegmentMatches(segment, ranSegment))
  )
}

function commandSegmentMatches(cited: string, ran: string): boolean {
  const citedTokens = commandSegmentTokens(cited)
  const ranTokens = commandSegmentTokens(ran)
  if (citedTokens.isEmpty || ranTokens.isEmpty) return false
  if (citedTokens.join(' ') === ranTokens.join(' ')) return true
  if (citedTokens.length < 2 || citedTokens[0] !== ranTokens[0]) return false

  const ranTokenSet = new Set(ranTokens)
  return citedTokens.every((token) => ranTokenSet.has(token))
}

function commandSegments(value: string): string[] {
  let parts = [value]
  for (const separator of CommandSegmentSeparators) {
    parts = parts.flatMap((part) => part.split(separator))
  }

  return parts
    .map((part) => part.trim())
    .filter((part) => !!part && !part.startsWith('#'))
}

function commandSegmentTokens(value: string): string[] {
  return value
    .trim()
    .replace(/["']/gu, '')
    .split(/\s+/u)
    .filter(Boolean)
}

function normalizeEvidencePath(value: LooseOptional<string>): Nullable<string> {
  const normalized = value?.replace(/\\/g, '/').replace(/^\/+/, '').trim()
  return normalized ? normalized : null
}

function toHostEvidenceMatch(record: ChatContextEvidenceRecord): GoalStepHostEvidenceMatch {
  return {
    id: record.id,
    kind: record.kind,
    toolName: record.toolName,
    createdAt: record.createdAt,
    summary: record.summary,
    path: toNullable(record.path),
  }
}

function dedupeHostEvidenceMatches(
  matches: GoalStepHostEvidenceMatch[]
): GoalStepHostEvidenceMatch[] {
  const seen = new Set<string>()
  const deduped: GoalStepHostEvidenceMatch[] = []
  for (const match of matches) {
    if (seen.has(match.id)) continue
    seen.add(match.id)
    deduped.push(match)
  }
  return deduped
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

export {
  assertCanBlockGoal,
  assertGoalStepHostEvidenceVerified,
  assertGoalStepVerificationAfterDiffEvidence,
  buildGoalCompletionAttemptUpsertInput,
  buildGoalStateUpsertInput,
  buildGoalTerminalUpsertInput,
  buildGoalUpsertInput,
  completeGoalStep,
  findCurrentGoalArtifact,
  GoalArtifactId,
  isGoalArtifact,
  MinBlockedAuditTurns,
  resolveGoalStepHostEvidence,
  toGoalSnapshot,
}
export type {
  GoalConstraint,
  GoalSnapshot,
  GoalStatus,
  GoalStep,
  GoalStepEvidenceClaim,
  GoalStepHostEvidenceResult,
}
