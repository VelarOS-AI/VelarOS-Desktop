import { isBlank,isEmpty, isNonBlankString, toNullable } from '@velaros-ai/core'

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

export function getPersistableChatSessionsForDisk(
  sessions: readonly ChatSession[]
): ChatSession[] {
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
  context: ChatSession
): Record<string, unknown> {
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
    workspaceContexts: [session].map(buildWorkspaceContextFingerprint),
    projectRef: session.rootPath,
    workspaceSourceRoot: session.workspaceSourceRoot,
    // 上下文治理状态机（压缩视图/转交建议）在会话空闲时也会变化（手动/hook 压缩、布防转交卡），
    // 不入指纹则要等下一次 run 边沿才落盘——重启会丢转交代数/runway 记账与压缩视图。
    contextGovernance: {
      contextViewId: session.contextView?.id ?? null,
      contextViewCount: session.contextViewStore.views.length,
      compactionStatus: session.runtime.contextCompaction.status,
      handoffStatus: session.runtime.handoffSuggestion.status,
      handoffGenerations: session.runtime.handoffSuggestion.compactionGenerations,
      handoffArmedCardId: session.runtime.handoffSuggestion.armedCardId,
      handoffRunwaySampleCount: session.runtime.handoffSuggestion.runwaySamples.length,
    },
    // 建议在 run 结束后异步返回；单独纳入即时指纹，确保无需等待下一次消息或卸载就落盘。
    nextStepSuggestionCache: session.nextStepSuggestionCache,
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
