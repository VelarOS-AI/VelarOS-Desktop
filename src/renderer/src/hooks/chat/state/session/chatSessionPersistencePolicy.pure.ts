import { isBlank, isNonBlankString, isPresent, toNullable } from '@velaros-ai/velaros/core'

import type { ChatMessagePaging, ChatSession } from '../../runtime/models/chatTypes'

type ImmediateChatSessionPersistenceFingerprints = Record<string, string>

interface ImmediateChatSessionPersistencePlan {
  sessions: ChatSession[]
  fingerprints: ImmediateChatSessionPersistenceFingerprints
}

interface ImmediateChatSessionPersistenceOptions {
  baselineOnly?: boolean
  fingerprint?: (session: ChatSession) => string
}

export function shouldPersistChatSessionToDisk(session: ChatSession): boolean {
  // 普通工作区显式保存 null，人员会话保存 ID；未创建的占位会话仍不落盘。
  return (
    (session.personId === null || isNonBlankString(session.personId)) &&
    isNonBlankString(session.id) &&
    (session.folderId === null || isNonBlankString(session.folderId))
  )
}

export function getPersistableChatSessionsForDisk(sessions: readonly ChatSession[]): ChatSession[] {
  // 未选人的占位会话不随同组的真实工作记录落盘。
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

function buildRuntimeInteractionFingerprint(session: ChatSession): Record<string, unknown> {
  const runtime = session.runtime
  return {
    isStreaming: session.isStreaming,
    status: runtime.status,
    teamPhase: runtime.teamPhase,
    lastError: runtime.lastError,
    lastRunStartedAt: runtime.lastRunStartedAt,
    lastRunFinishedAt: runtime.lastRunFinishedAt,
    awaitingConfirmationId: runtime.awaitingConfirmationId,
    awaitingConfirmationExecutionId: runtime.awaitingConfirmationExecutionId,
    awaitingConfirmationMessage: runtime.awaitingConfirmationMessage,
    awaitingInputExecutionId: runtime.awaitingInputExecutionId,
    awaitingInputQuestion: runtime.awaitingInputQuestion,
  }
}

function buildProjectContextFingerprint(context: ChatSession): Record<string, unknown> {
  return {
    id: context.id,
    personId: context.personId,
    folderId: context.folderId,
    title: context.title,
    isMemberPinned: context.isMemberPinned,
    space: context.space,
    rootPath: context.rootPath,
    browserSiteUrl: context.browserSiteUrl,
    active: buildTimelineStructureFingerprint(context.messages, context.messagePaging),
    runtimeInteraction: {
      isStreaming: context.isStreaming,
      status: context.runtime.status,
      teamPhase: context.runtime.teamPhase,
      lastError: context.runtime.lastError,
      lastRunStartedAt: context.runtime.lastRunStartedAt,
      lastRunFinishedAt: context.runtime.lastRunFinishedAt,
    },
    workspaceSourceRoot: context.workspaceSourceRoot,
  }
}

export function buildImmediateChatSessionPersistenceFingerprint(
  session: ChatSession,
  requestSnapshots?: readonly string[]
): string {
  if (!shouldPersistChatSessionToDisk(session)) return ''

  return JSON.stringify({
    active: buildTimelineStructureFingerprint(session.messages, session.messagePaging),
    runtimeInteraction: buildRuntimeInteractionFingerprint(session),
    // 已结束会话仍会补回正文或改动卡。随实际投影游标一起保存，流式预览沿用收尾写盘。
    settledSequence: session.isStreaming ? undefined : session.streamRecoveryCheckpoint?.sequence,
    workspaceContext: buildProjectContextFingerprint(session),
    projectRef: session.rootPath,
    resourceView: session.resourceView,
    workspaceSourceRoot: session.workspaceSourceRoot,
    selectedProvider: session.selectedProvider,
    selectedModel: session.selectedModel,
    // 建议在 run 结束后异步返回；单独纳入即时指纹，确保无需等待下一次消息或卸载就落盘。
    nextStepSuggestionCache: session.nextStepSuggestionCache,
    requestSnapshots:
      requestSnapshots ??
      session.turnContexts.filter((item) => item.requestSnapshot).map((item) => item.id),
  })
}

/** 订阅独占缓存；store 不可变更新保证同引用内容不变，弱引用不保留已删除会话。 */
export function createImmediateChatSessionPersistenceFingerprint(): (
  session: ChatSession
) => string {
  const sessions = new WeakMap<ChatSession, string>()
  const snapshots = new WeakMap<ChatSession['turnContexts'], string[]>()
  return (session) => {
    const cached = sessions.get(session)
    if (isPresent(cached)) return cached
    let ids = snapshots.get(session.turnContexts)
    if (!ids) {
      ids = session.turnContexts.filter((item) => item.requestSnapshot).map((item) => item.id)
      snapshots.set(session.turnContexts, ids)
    }
    const fingerprint = buildImmediateChatSessionPersistenceFingerprint(session, ids)
    sessions.set(session, fingerprint)
    return fingerprint
  }
}

export function planImmediateChatSessionPersistence(
  sessions: readonly ChatSession[],
  previousFingerprints: ImmediateChatSessionPersistenceFingerprints,
  options: ImmediateChatSessionPersistenceOptions = {}
): ImmediateChatSessionPersistencePlan {
  const fingerprints: ImmediateChatSessionPersistenceFingerprints = {}
  const sessionsToPersist: ChatSession[] = []

  for (const session of sessions) {
    const fingerprint = (options.fingerprint ?? buildImmediateChatSessionPersistenceFingerprint)(
      session
    )
    fingerprints[session.id] = fingerprint

    if (options.baselineOnly || isBlank(fingerprint)) {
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
