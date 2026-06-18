import type {
  ChatSession,
  ChatSessionHeadSnapshot,
  ConversationCheckpoint,
} from '../../runtime/models/chatTypes'

import { AppError } from '@velaros/core/error'

import { createRuntimeState } from './chatSessionFactories'
import { forkAtCheckpoint } from './conversationCheckpoints.pure'

/**
 * 会话级时间旅行的纯状态变换（作用于 ChatSession）。
 *
 * 核心是非破坏式：后退到过去检查点时把当前「头部」完整数组存进 `headSnapshot`，可见数组裁到检查点
 * 边界；前进/重做从 `headSnapshot` 重新切片或恢复头部；在过去发新消息时 fork（丢弃旧未来分支）。
 * 时间旅行只改「视图 + 工作区」，不删消息/记忆，因而可来回。
 */

function headSourceOf(
  session: ChatSession,
  headWorkspace: HeadWorkspaceCapture
): ChatSessionHeadSnapshot {
  // 已在时间旅行中则以保存的头部为基准切片；否则以当前可见数组为头部。
  return (
    session.headSnapshot ?? {
      messages: session.messages,
      messagePaging: session.messagePaging,
      messageRunMarkers: session.messageRunMarkers,
      trace: session.trace,
      turnContexts: session.turnContexts,
      workspaceSnapshot: headWorkspace.snapshot,
      workspaceCheckpointId: headWorkspace.checkpointId,
    }
  )
}

/** 进入时间旅行（headSnapshot 为空）时由调用方捕获的头部多根工作区快照。 */
export interface HeadWorkspaceCapture {
  snapshot: ChatSessionHeadSnapshot['workspaceSnapshot']
  checkpointId: Nullable<string>
}

const UnsupportedHeadWorkspace: HeadWorkspaceCapture = {
  snapshot: { roots: [] },
  checkpointId: null,
}

function clearedRuntimeFields(session: ChatSession): Partial<ChatSession> {
  return {
    isStreaming: false,
    runtime: createRuntimeState(),
    executionGraph: null,
    workerThreads: [],
    contextView: null,
    contextViewStore: {
      ...session.contextViewStore,
      activeViewId: null,
      views: [],
    },
  }
}

function sliceHeadMessagesToCheckpoint(
  head: ChatSessionHeadSnapshot,
  checkpointMessageCount: number
): Pick<ChatSession, 'messages' | 'messagePaging'> {
  const headPaging = head.messagePaging?.loadedFromIndex ? head.messagePaging : null
  const headTotalCount = headPaging?.totalCount ?? head.messages.length
  const requestedMessageCount = Math.floor(checkpointMessageCount)
  if (requestedMessageCount > headTotalCount) {
    throw new AppError(
      'VALIDATION',
      'checkpoint boundary is no longer available because the conversation head was compacted or truncated.'
    )
  }

  const messageCount = Math.max(0, requestedMessageCount)
  if (!headPaging) return {
      messages: head.messages.slice(0, messageCount),
      messagePaging: null,
    }

  const loadedFromIndex = Math.min(headPaging.loadedFromIndex, messageCount)
  const visibleCount = Math.max(0, messageCount - headPaging.loadedFromIndex)
  return {
    messages: head.messages.slice(0, visibleCount),
    messagePaging: loadedFromIndex > 0
      ? { loadedFromIndex, totalCount: messageCount }
      : null,
  }
}

/** 把会话视图还原到某检查点（保留头部到 headSnapshot，可前进/重做）。 */
export function restoreSessionToCheckpoint(
  session: ChatSession,
  checkpoint: ConversationCheckpoint,
  headWorkspace: HeadWorkspaceCapture = UnsupportedHeadWorkspace,
  now: number = Date.now()
): ChatSession {
  const head = headSourceOf(session, headWorkspace)
  const window = sliceHeadMessagesToCheckpoint(head, checkpoint.messageCount)
  const messages = window.messages
  const keptMessageIds = new Set(messages.map((message) => message.id))
  return {
    ...session,
    ...clearedRuntimeFields(session),
    messages,
    messagePaging: window.messagePaging,
    messageRunMarkers: head.messageRunMarkers.filter((marker) =>
      keptMessageIds.has(marker.messageId)
    ),
    trace: head.trace.filter((event) => event.timestamp < checkpoint.cutoffTimestamp),
    turnContexts: head.turnContexts.filter(
      (context) => context.timestamp < checkpoint.cutoffTimestamp
    ),
    headSnapshot: head,
    checkpoints: { ...session.checkpoints, activeCheckpointId: checkpoint.id },
    updatedAt: now,
  }
}

/** 从时间旅行回到「活动头部」（恢复完整头部并清空快照）。 */
export function restoreSessionToHead(
  session: ChatSession,
  now: number = Date.now()
): ChatSession {
  const head = session.headSnapshot
  if (!isPresent(head)) return {
      ...session,
      checkpoints: { ...session.checkpoints, activeCheckpointId: null },
    }
  return {
    ...session,
    ...clearedRuntimeFields(session),
    messages: head.messages,
    messagePaging: toNullable(head.messagePaging),
    messageRunMarkers: head.messageRunMarkers,
    trace: head.trace,
    turnContexts: head.turnContexts,
    headSnapshot: null,
    checkpoints: { ...session.checkpoints, activeCheckpointId: null },
    updatedAt: now,
  }
}

export function resolveCheckpointReplyCompletionTarget(
  session: ChatSession,
  checkpoint: ConversationCheckpoint
): ConversationCheckpoint {
  const head = session.headSnapshot ?? {
    messages: session.messages,
    messagePaging: session.messagePaging,
    messageRunMarkers: session.messageRunMarkers,
    trace: session.trace,
    turnContexts: session.turnContexts,
    workspaceSnapshot: { roots: [] },
    workspaceCheckpointId: null,
  }
  const userIndex = checkpoint.messageCount
  const userMessage = head.messages[userIndex]
  if (userMessage?.role !== 'user') return checkpoint

  for (let index = userIndex + 1; index < head.messages.length; index += 1) {
    const message = head.messages[index]
    if (message.role === 'user') return checkpoint
    if (message.role !== 'assistant') {
      continue
    }

    const marker = head.messageRunMarkers.find((entry) => entry.messageId === message.id)
    if (marker && marker.status !== 'completed') {
      continue
    }

    const nextUser = head.messages
      .slice(index + 1)
      .find((entry) => entry.role === 'user')
    const cutoffTimestamp =
      isFiniteNumber(nextUser?.timestamp) && nextUser!.timestamp > 0
        ? nextUser!.timestamp
        : isFiniteNumber(message.timestamp) && message.timestamp > 0
          ? message.timestamp + 1
          : checkpoint.cutoffTimestamp

    return {
      ...checkpoint,
      messageCount: index + 1,
      cutoffTimestamp: Math.max(checkpoint.cutoffTimestamp, cutoffTimestamp),
    }
  }

  return checkpoint
}

export interface ForkOnSendResult {
  checkpoints: ChatSession['checkpoints']
  headSnapshot: ChatSession['headSnapshot']
  /** 因 fork 丢弃的未来分支检查点（调用方据此清理工作区快照）。 */
  evicted: ConversationCheckpoint[]
}

/**
 * 在「过去某检查点」发出新消息时 fork：丢弃该点之后的未来分支检查点、丢弃 headSnapshot（放弃旧未来）。
 *
 * 未在时间旅行时原样返回。可见消息的截断由发送流程（用裁过的 messages 续接新消息）天然完成。
 */
export function forkSessionTimelineOnSend(session: ChatSession): ForkOnSendResult {
  const activeId = session.checkpoints.activeCheckpointId
  if (!isPresent(activeId)) return { checkpoints: session.checkpoints, headSnapshot: session.headSnapshot, evicted: [] }
  const fork = forkAtCheckpoint(session.checkpoints, activeId)
  return { checkpoints: fork.timeline, headSnapshot: null, evicted: fork.evicted }
}
