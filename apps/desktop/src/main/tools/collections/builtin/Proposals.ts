import type { ActiveContextArtifact, ActiveContextUpsertInput } from '@velaros-ai/agent/protocol'
import { isFiniteNumber, isString, isTrue, toNullable, toOptional } from '@velaros-ai/core'

const ProposalArtifactId = 'active-proposal'

type ProposalStatus = 'drafting' | 'reviewing' | 'complete'

interface ProposalMetadata extends Record<string, unknown> {
  proposal: true
  proposalStatus: ProposalStatus
  documentPath: string
  revision: number
  createdAt: number
  completedAt?: number
  latestFeedback?: string
}

interface ProposalSnapshot {
  id: string
  title: string
  summary: string
  status: ProposalStatus
  documentPath: string
  revision: number
  createdAt: number
  updatedAt: number
  completedAt: Nullable<number>
  latestFeedback: Nullable<string>
}

function isProposalArtifact(artifact: ActiveContextArtifact): boolean {
  return artifact.kind === 'plan' && isTrue(artifact.metadata?.proposal)
}

function normalizeProposalStatus(value: unknown): ProposalStatus {
  return value === 'complete' || value === 'reviewing' ? value : 'drafting'
}

function toProposalSnapshot(artifact: ActiveContextArtifact): ProposalSnapshot {
  const metadata = artifact.metadata ?? {}
  return {
    id: artifact.id,
    title: artifact.title,
    summary: artifact.content,
    status: normalizeProposalStatus(metadata.proposalStatus),
    documentPath: isString(metadata.documentPath) ? metadata.documentPath : '',
    // 守卫单源（§1.6）：`isFiniteNumber` 直接把 unknown 收窄成 number，
    // 因此不再需要 `Number(...)` 再转一次——旧写法里那层 `Number()` 是死的
    // （`Number.isFinite` 不做隐式转换，能过判定的本来就已经是 number）。
    revision: isFiniteNumber(metadata.revision) ? Math.max(1, Math.floor(metadata.revision)) : 1,
    createdAt: isFiniteNumber(metadata.createdAt)
      ? Math.max(0, Math.floor(metadata.createdAt))
      : artifact.createdAt,
    updatedAt: artifact.updatedAt,
    completedAt: isFiniteNumber(metadata.completedAt)
      ? Math.max(0, Math.floor(metadata.completedAt))
      : null,
    latestFeedback: isString(metadata.latestFeedback) ? metadata.latestFeedback : null,
  }
}

function findCurrentProposalArtifact(
  artifacts: readonly ActiveContextArtifact[]
): Nullable<ActiveContextArtifact> {
  return toNullable(
    artifacts
      .filter(isProposalArtifact)
      .filter((artifact) => artifact.status !== 'archived')
      .sort((left, right) => right.updatedAt - left.updatedAt)[0]
  )
}

function buildProposalUpsertInput(input: {
  existing?: LooseOptional<ActiveContextArtifact>
  title: string
  summary: string
  documentPath: string
  status: ProposalStatus
  feedback?: LooseOptional<string>
  now: number
}): ActiveContextUpsertInput {
  const previous = input.existing ? toProposalSnapshot(input.existing) : null
  const revision = previous ? previous.revision + 1 : 1
  const latestFeedback = input.feedback ?? previous?.latestFeedback
  const metadata: ProposalMetadata = {
    proposal: true,
    proposalStatus: input.status,
    documentPath: input.documentPath,
    revision,
    createdAt: previous?.createdAt ?? input.now,
    completedAt: toOptional(input.status === 'complete' ? input.now : null),
    latestFeedback: toOptional(latestFeedback),
  }

  return {
    id: ProposalArtifactId,
    kind: 'plan',
    scope: 'session',
    status: input.status === 'complete' ? 'completed' : 'active',
    title: input.title,
    content: input.summary,
    metadata,
  }
}

export {
  buildProposalUpsertInput,
  findCurrentProposalArtifact,
  isProposalArtifact,
  toProposalSnapshot,
}
export type { ProposalSnapshot, ProposalStatus }
