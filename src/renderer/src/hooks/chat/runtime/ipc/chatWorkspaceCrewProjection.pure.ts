import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import type {
  ChatSession,
  ChatWorkspaceCrewAgentRunRecord,
  ChatWorkspaceCrewEnvelopeStatus,
  ChatWorkspaceCrewRunStatus,
} from '../models/chatTypes'

const WorkspaceCrewRunStatuses = new Set<ChatWorkspaceCrewRunStatus>([
  'idle',
  'running',
  'blocked',
  'awaiting-input',
  'suspended',
  'interrupted',
  'completed',
  'failed',
])

const WorkspaceCrewEnvelopeStatuses = new Set<ChatWorkspaceCrewEnvelopeStatus>([
  'accepted',
  'running',
  'completed',
  'failed',
  'timeout',
  'rejected',
  'cancelled',
])

const ActiveWorkspaceCrewRunStatuses = new Set<ChatWorkspaceCrewRunStatus>([
  'running',
  'blocked',
  'awaiting-input',
])

type WorkspaceCrewRunInput = Record<string, unknown>
type WorkspaceCrewRunIdentity = Pick<
  ChatWorkspaceCrewAgentRunRecord,
  | 'runId'
  | 'parentCrewSessionId'
  | 'instanceId'
  | 'laneSourceSessionId'
  | 'runKind'
  | 'spaceKind'
  | 'workspaceRoot'
  | 'title'
>
type WorkspaceCrewRunLifecycle = Pick<
  ChatWorkspaceCrewAgentRunRecord,
  'runStatus' | 'lastEnvelopeStatus' | 'createdAt' | 'updatedAt'
>
type WorkspaceCrewRunRefs = Pick<
  ChatWorkspaceCrewAgentRunRecord,
  'transcriptRef' | 'debugRef' | 'artifactRefs'
>

function normalizeWorkspaceCrewRunStatus(value: unknown): Nullable<ChatWorkspaceCrewRunStatus> {
  if (!isString(value)) return null
  const status = value as ChatWorkspaceCrewRunStatus
  return WorkspaceCrewRunStatuses.has(status) ? status : null
}

function normalizeWorkspaceCrewEnvelopeStatus(
  value: unknown
): Nullable<ChatWorkspaceCrewEnvelopeStatus> {
  if (!isPresent(value)) return null
  if (!isString(value)) return null
  const status = value as ChatWorkspaceCrewEnvelopeStatus
  return WorkspaceCrewEnvelopeStatuses.has(status) ? status : null
}

function normalizeWorkspaceCrewSpaceKind(value: unknown): Nullable<WorkspaceSpaceKind> {
  if (
    value === WorkspaceSpaceKind.Project ||
    value === WorkspaceSpaceKind.Browser ||
    value === WorkspaceSpaceKind.System
  ) return value
  return null
}

function normalizeWorkspaceCrewArtifactRefs(
  value: unknown
): ChatWorkspaceCrewAgentRunRecord['artifactRefs'] {
  if (!isArray(value)) return []
  return value.flatMap((entry) => {
    if (!entry || !isObject(entry)) return []
    const record = entry as Record<string, unknown>
    if (
      !isString(record.artifactId) ||
      !isString(record.kind) ||
      !isString(record.label) ||
      !isString(record.ref)
    ) return []
    return [{
      artifactId: record.artifactId,
      kind: record.kind,
      label: record.label,
      ref: record.ref,
    }]
  })
}

function normalizeWorkspaceCrewRunIdentity(
  record: WorkspaceCrewRunInput
): Nullable<WorkspaceCrewRunIdentity> {
  const spaceKind = normalizeWorkspaceCrewSpaceKind(record.spaceKind)
  if (
    !isString(record.runId) ||
    !isString(record.parentCrewSessionId) ||
    !isString(record.instanceId) ||
    !isString(record.laneSourceSessionId) ||
    (record.runKind !== 'principal' && record.runKind !== 'background') ||
    !spaceKind ||
    !isString(record.title)
  ) return null

  return {
    runId: record.runId,
    parentCrewSessionId: record.parentCrewSessionId,
    instanceId: record.instanceId,
    laneSourceSessionId: record.laneSourceSessionId,
    runKind: record.runKind,
    spaceKind,
    workspaceRoot: isNonBlankString(record.workspaceRoot) ? record.workspaceRoot : null,
    title: record.title,
  }
}

function normalizeWorkspaceCrewRunLifecycle(
  record: WorkspaceCrewRunInput
): Nullable<WorkspaceCrewRunLifecycle> {
  const runStatus = normalizeWorkspaceCrewRunStatus(record.runStatus)
  if (
    !runStatus ||
    !isNumber(record.createdAt) ||
    !isNumber(record.updatedAt)
  ) return null

  return {
    runStatus,
    lastEnvelopeStatus: normalizeWorkspaceCrewEnvelopeStatus(record.lastEnvelopeStatus),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

function normalizeWorkspaceCrewRunRefs(
  record: WorkspaceCrewRunInput
): Nullable<WorkspaceCrewRunRefs> {
  if (
    !isString(record.transcriptRef) ||
    !isString(record.debugRef)
  ) return null

  return {
    transcriptRef: record.transcriptRef,
    debugRef: record.debugRef,
    artifactRefs: normalizeWorkspaceCrewArtifactRefs(record.artifactRefs),
  }
}

function normalizeWorkspaceCrewRun(value: unknown): Nullable<ChatWorkspaceCrewAgentRunRecord> {
  if (!value || !isObject(value)) return null
  const record = value as WorkspaceCrewRunInput
  const identity = normalizeWorkspaceCrewRunIdentity(record)
  const lifecycle = normalizeWorkspaceCrewRunLifecycle(record)
  const refs = normalizeWorkspaceCrewRunRefs(record)
  if (!identity || !lifecycle || !refs) return null

  return {
    ...identity,
    ...lifecycle,
    ...refs,
  }
}

function areArtifactRefsEqual(
  left: ChatWorkspaceCrewAgentRunRecord['artifactRefs'],
  right: ChatWorkspaceCrewAgentRunRecord['artifactRefs']
): boolean {
  if (left.length !== right.length) return false
  return left.every((entry, index) => {
    const next = right[index]
    return !!next &&
      entry.artifactId === next.artifactId &&
      entry.kind === next.kind &&
      entry.label === next.label &&
      entry.ref === next.ref
  })
}

function areWorkspaceCrewRunsEqual(
  left: ChatWorkspaceCrewAgentRunRecord,
  right: ChatWorkspaceCrewAgentRunRecord
): boolean {
  return left.runId === right.runId &&
    left.parentCrewSessionId === right.parentCrewSessionId &&
    left.instanceId === right.instanceId &&
    left.laneSourceSessionId === right.laneSourceSessionId &&
    left.runKind === right.runKind &&
    left.spaceKind === right.spaceKind &&
    left.workspaceRoot === right.workspaceRoot &&
    left.title === right.title &&
    left.runStatus === right.runStatus &&
    left.lastEnvelopeStatus === right.lastEnvelopeStatus &&
    left.createdAt === right.createdAt &&
    left.updatedAt === right.updatedAt &&
    left.transcriptRef === right.transcriptRef &&
    left.debugRef === right.debugRef &&
    areArtifactRefsEqual(left.artifactRefs, right.artifactRefs)
}

function areWorkspaceCrewRunListsEqual(
  left: readonly ChatWorkspaceCrewAgentRunRecord[],
  right: readonly ChatWorkspaceCrewAgentRunRecord[]
): boolean {
  if (left.length !== right.length) return false
  return left.every((entry, index) => {
    const next = right[index]
    return !!next && areWorkspaceCrewRunsEqual(entry, next)
  })
}

export function projectWorkspaceCrewRunsFromDebugSnapshot(
  sessionId: string,
  snapshot: unknown
): Nullable<ChatWorkspaceCrewAgentRunRecord[]> {
  if (!snapshot || !isObject(snapshot)) return null
  const record = snapshot as Record<string, unknown>
  if (record.parentCrewSessionId !== sessionId) return null
  if (!isArray(record.runs)) return null

  return record.runs.flatMap((entry) => {
    const run = normalizeWorkspaceCrewRun(entry)
    return run ? [run] : []
  })
}

export function applyWorkspaceCrewDebugSnapshotToSession(
  session: ChatSession,
  snapshot: unknown
): ChatSession {
  const crewAgentRuns = projectWorkspaceCrewRunsFromDebugSnapshot(session.id, snapshot)
  if (!crewAgentRuns) return session
  if (!session.workspaceContexts.isEmpty)
    return applyWorkspaceCrewRunsToWorkspaceContexts(session, crewAgentRuns)
  if (areWorkspaceCrewRunListsEqual(session.crewAgentRuns, crewAgentRuns)) return session
  return {
    ...session,
    crewAgentRuns,
  }
}

export function hasActiveWorkspaceCrewRun(
  runs: readonly ChatWorkspaceCrewAgentRunRecord[]
): boolean {
  return runs.some((run) => ActiveWorkspaceCrewRunStatuses.has(run.runStatus))
}

function applyWorkspaceCrewRunsToWorkspaceContexts(
  session: ChatSession,
  crewAgentRuns: ChatWorkspaceCrewAgentRunRecord[]
): ChatSession {
  let changed = false
  const resolveRunContextId = (
    run: ChatWorkspaceCrewAgentRunRecord
  ): Nullable<string> => {
    const workspaceRoot = run.workspaceRoot?.trim()
    if (workspaceRoot) {
      const matchingContext = session.workspaceContexts.find(
        (context) => context.rootPath?.trim() === workspaceRoot
      )
      if (matchingContext) return matchingContext.id
    }

    return null
  }
  const workspaceContexts = session.workspaceContexts.map((context) => {
    const nextRuns = crewAgentRuns.filter((run) => resolveRunContextId(run) === context.id)
    if (areWorkspaceCrewRunListsEqual(context.crewAgentRuns, nextRuns)) return context
    changed = true
    return {
      ...context,
      crewAgentRuns: nextRuns,
    }
  })
  const topLevelChanged = !areWorkspaceCrewRunListsEqual(session.crewAgentRuns, crewAgentRuns)

  if (!changed && !topLevelChanged) return session

  return {
    ...session,
    crewAgentRuns,
    workspaceContexts,
  }
}
