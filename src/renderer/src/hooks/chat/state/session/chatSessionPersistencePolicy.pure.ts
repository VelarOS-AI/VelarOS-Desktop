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
  return messages.length > 0 || (messagePaging?.totalCount ?? 0) > 0
}

export function sessionHasPersistableConversation(session: ChatSession): boolean {
  if (timelineHasPersistableMessages(session.messages, session.messagePaging)) {
    return true
  }

  if (
    session.headSnapshot &&
    timelineHasPersistableMessages(
      session.headSnapshot.messages,
      session.headSnapshot.messagePaging
    )
  ) {
    return true
  }

  return session.branches.some((branch) => {
    const state = branch.state
    if (!state) {
      return false
    }
    if (timelineHasPersistableMessages(state.messages, state.messagePaging)) {
      return true
    }
    return !!state.headSnapshot &&
      timelineHasPersistableMessages(
        state.headSnapshot.messages,
        state.headSnapshot.messagePaging
      )
  })
}

export function shouldPersistChatSessionToDisk(session: ChatSession): boolean {
  return sessionHasPersistableConversation(session)
}

export function getPersistableChatSessionsForDisk(
  sessions: readonly ChatSession[]
): ChatSession[] {
  return sessions.filter(shouldPersistChatSessionToDisk)
}

export function chooseRestoredChatSessionsForStartup(
  sessions: readonly ChatSession[]
): ChatSession[] {
  const persistableSessions = getPersistableChatSessionsForDisk(sessions)
  return persistableSessions.length > 0 ? persistableSessions : [...sessions]
}

function buildTimelineStructureFingerprint(
  messages: ReadonlyArray<ChatSession['messages'][number]>,
  messagePaging: LooseOptional<ChatMessagePaging>
): Record<string, unknown> {
  const lastMessage = messages.at(-1)
  return {
    count: messages.length,
    pagingStart: messagePaging?.loadedFromIndex ?? null,
    pagingTotal: messagePaging?.totalCount ?? null,
    lastId: lastMessage?.id ?? null,
    lastRole: lastMessage?.role ?? null,
    lastTimestamp: lastMessage?.timestamp ?? null,
  }
}

function buildCheckpointStructureFingerprint(
  timeline: ChatSession['checkpoints']
): Record<string, unknown> {
  const lastCheckpoint = timeline.checkpoints.at(-1)
  return {
    activeCheckpointId: timeline.activeCheckpointId,
    count: timeline.checkpoints.length,
    lastId: lastCheckpoint?.id ?? null,
    lastMessageCount: lastCheckpoint?.messageCount ?? null,
    lastWorkspaceRootCount: lastCheckpoint?.workspaceSnapshot.roots.length ?? null,
  }
}

function buildBranchStructureFingerprint(
  branch: ChatSession['branches'][number]
): Record<string, unknown> {
  return {
    id: branch.id,
    name: branch.name,
    parentBranchId: branch.parentBranchId,
    forkedFromCheckpointId: branch.forkedFromCheckpointId,
    updatedAt: branch.updatedAt,
    worktreePath: branch.worktreePath,
    state: branch.state
      ? {
          active: buildTimelineStructureFingerprint(
            branch.state.messages,
            branch.state.messagePaging
          ),
          head: branch.state.headSnapshot
            ? buildTimelineStructureFingerprint(
                branch.state.headSnapshot.messages,
                branch.state.headSnapshot.messagePaging
              )
            : null,
          checkpoints: buildCheckpointStructureFingerprint(branch.state.checkpoints),
        }
      : null,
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

export function buildImmediateChatSessionPersistenceFingerprint(session: ChatSession): string {
  if (!shouldPersistChatSessionToDisk(session)) {
    return ''
  }

  return JSON.stringify({
    activeBranchId: session.activeBranchId,
    active: buildTimelineStructureFingerprint(session.messages, session.messagePaging),
    head: session.headSnapshot
      ? buildTimelineStructureFingerprint(
          session.headSnapshot.messages,
          session.headSnapshot.messagePaging
        )
      : null,
    checkpoints: buildCheckpointStructureFingerprint(session.checkpoints),
    branches: session.branches.map(buildBranchStructureFingerprint),
    runtimeInteraction: buildRuntimeInteractionFingerprint(session),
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
