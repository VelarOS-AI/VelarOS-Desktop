import { isBlank, isEmpty, isNonBlankString, isPresent, toNullable } from '@velaros-ai/velaros/core'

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

function timelineHasPersistableMessages(
  messages: readonly unknown[],
  messagePaging: LooseOptional<ChatMessagePaging>
): boolean {
  return !isEmpty(messages) || (messagePaging?.totalCount ?? 0) > 0
}

export function sessionHasPersistableConversation(session: ChatSession): boolean {
  // 会话一旦实体化进 chat.sessions，就代表用户创建过的状态；占位会话不会进入该数组。
  if (isNonBlankString(session.id) && isNonBlankString(session.folderId)) return true
  if (timelineHasPersistableMessages(session.messages, session.messagePaging)) return true
  // 工作区被实际使用过也值得持久化：浏览器工作区记录了网址 / 项目工作区挂载了根目录。
  if (isNonBlankString(session.browserSiteUrl)) return true
  if (isNonBlankString(session.rootPath)) return true

  return false
}

export const shouldPersistChatSessionToDisk = sessionHasPersistableConversation

export function getPersistableChatSessionsForDisk(sessions: readonly ChatSession[]): ChatSession[] {
  // folder 级完整持久化：只要 folder 内有任一可持久化成员，就连同其它成员（含空的系统成员）一起存，
  // 保证重启后对话结构完整、不丢成员。
  const persistableFolderIds = new Set(
    sessions.filter(shouldPersistChatSessionToDisk).map((session) => session.folderId)
  )
  return sessions.filter((session) => persistableFolderIds.has(session.folderId))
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
    folderId: context.folderId,
    title: context.title,
    isPinned: context.isPinned,
    isMemberPinned: context.isMemberPinned,
    sidebarOrder: context.sidebarOrder,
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
