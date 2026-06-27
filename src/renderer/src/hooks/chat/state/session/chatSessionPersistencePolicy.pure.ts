import type { ChatMessagePaging, ChatSession } from '../../runtime/models/chatTypes'

export type ImmediateChatSessionPersistenceFingerprints = Record<string, string>

export interface ImmediateChatSessionPersistencePlan {
  sessions: ChatSession[]
  fingerprints: ImmediateChatSessionPersistenceFingerprints
}

export interface ImmediateChatSessionPersistenceOptions {
  baselineOnly?: boolean
}

function timelineHasPersistableMessages(
  messages: readonly unknown[],
  messagePaging: LooseOptional<ChatMessagePaging>
): boolean {
  return !messages.isEmpty || (messagePaging?.totalCount ?? 0) > 0
}

export function sessionHasPersistableConversation(session: ChatSession): boolean {
  if (timelineHasPersistableMessages(session.messages, session.messagePaging)) return true

  return session.workspaceContexts.some((context) => {
    return timelineHasPersistableMessages(context.messages, context.messagePaging)
  })
}

export const shouldPersistChatSessionToDisk = sessionHasPersistableConversation

export function getPersistableChatSessionsForDisk(
  sessions: readonly ChatSession[]
): ChatSession[] {
  return sessions.filter(shouldPersistChatSessionToDisk)
}

export { getPersistableChatSessionsForDisk as chooseRestoredChatSessionsForStartup }

function buildTimelineStructureFingerprint(
  messages: ReadonlyArray<ChatSession['messages'][number]>,
  messagePaging: LooseOptional<ChatMessagePaging>
): Record<string, unknown> {
  const lastMessage = messages.at(-1)
  return {
    count: messages.length,
    pagingStart: toNullable(messagePaging?.loadedFromIndex),
    pagingTotal: toNullable(messagePaging?.totalCount),
    lastId: toNullable(lastMessage?.id),
    lastRole: toNullable(lastMessage?.role),
    lastTimestamp: toNullable(lastMessage?.timestamp),
  }
}

function buildCheckpointStructureFingerprint(
  timeline: ChatSession['checkpoints']
): Record<string, unknown> {
  const lastCheckpoint = timeline.checkpoints.at(-1)
  return {
    count: timeline.checkpoints.length,
    lastId: toNullable(lastCheckpoint?.id),
    lastMessageCount: toNullable(lastCheckpoint?.messageCount),
    lastWorkspaceRootCount: toNullable(lastCheckpoint?.workspaceSnapshot.roots.length),
  }
}

function buildRuntimeInteractionFingerprint(session: ChatSession): Record<string, unknown> {
  const runtime = session.runtime
  return {
    isStreaming: session.isStreaming,
    status: runtime.status,
    teamPhase: runtime.teamPhase,
    lastError: runtime.lastError,
    lastRunStartedAt: runtime.lastRunStartedAt,
    lastRunFinishedAt: runtime.lastRunFinishedAt,
    awaitingConfirmationExecutionId: runtime.awaitingConfirmationExecutionId,
    awaitingConfirmationMessage: runtime.awaitingConfirmationMessage,
    awaitingConfirmationUserActionCardCount: runtime.awaitingConfirmationUserActionCards.length,
    awaitingInputExecutionId: runtime.awaitingInputExecutionId,
    awaitingInputQuestion: runtime.awaitingInputQuestion,
  }
}

function buildCrewAgentRunsFingerprint(session: ChatSession): Array<Record<string, unknown>> {
  return session.crewAgentRuns.map(buildCrewAgentRunFingerprint)
}

function buildCrewAgentRunFingerprint(
  run: ChatSession['crewAgentRuns'][number]
): Record<string, unknown> {
  return {
    runId: run.runId,
    parentCrewSessionId: run.parentCrewSessionId,
    instanceId: run.instanceId,
    laneSourceSessionId: run.laneSourceSessionId,
    runKind: run.runKind,
    spaceKind: run.spaceKind,
    workspaceRoot: run.workspaceRoot,
    title: run.title,
    runStatus: run.runStatus,
    lastEnvelopeStatus: run.lastEnvelopeStatus,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    transcriptRef: run.transcriptRef,
    debugRef: run.debugRef,
    artifactRefs: run.artifactRefs,
  }
}

function buildWorkspaceContextFingerprint(
  context: ChatSession['workspaceContexts'][number]
): Record<string, unknown> {
  return {
    id: context.id,
    title: context.title,
    space: context.space,
    rootPath: context.rootPath,
    active: buildTimelineStructureFingerprint(context.messages, context.messagePaging),
    checkpoints: buildCheckpointStructureFingerprint(context.checkpoints),
    runtimeInteraction: {
      isStreaming: context.isStreaming,
      status: context.runtime.status,
      teamPhase: context.runtime.teamPhase,
      lastError: context.runtime.lastError,
      lastRunStartedAt: context.runtime.lastRunStartedAt,
      lastRunFinishedAt: context.runtime.lastRunFinishedAt,
    },
    crewAgentRuns: context.crewAgentRuns.map(buildCrewAgentRunFingerprint),
    workspaceSourceRoot: context.workspaceSourceRoot,
  }
}

export function buildImmediateChatSessionPersistenceFingerprint(session: ChatSession): string {
  if (!shouldPersistChatSessionToDisk(session)) return ''

  return JSON.stringify({
    active: buildTimelineStructureFingerprint(session.messages, session.messagePaging),
    checkpoints: buildCheckpointStructureFingerprint(session.checkpoints),
    runtimeInteraction: buildRuntimeInteractionFingerprint(session),
    crewAgentRuns: buildCrewAgentRunsFingerprint(session),
    workspaceContexts: session.workspaceContexts.map(buildWorkspaceContextFingerprint),
    projectRef: session.projectRef,
    workspaceSourceRoot: session.workspaceSourceRoot,
  })
}

export function planImmediateChatSessionPersistence(
  sessions: readonly ChatSession[],
  previousFingerprints: ImmediateChatSessionPersistenceFingerprints,
  options: ImmediateChatSessionPersistenceOptions = {}
): ImmediateChatSessionPersistencePlan {
  const fingerprints: ImmediateChatSessionPersistenceFingerprints = {}
  const sessionsToPersist: ChatSession[] = []

  for (const session of sessions) {
    const fingerprint = buildImmediateChatSessionPersistenceFingerprint(session)
    fingerprints[session.id] = fingerprint

    if (options.baselineOnly || fingerprint.isBlank) {
      continue
    }

    if (previousFingerprints[session.id] !== fingerprint) {
      sessionsToPersist.push(session)
    }
  }

  return {
    sessions: sessionsToPersist,
    fingerprints,
  }
}
