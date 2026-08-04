import { serializeToolResultForRecall } from '@velaros-ai/agent/chat'
import type {
  CapabilityAutoApprovalNotice,
  ChatContextEvidenceRecord,
  ChatStreamNoticeEvent,
  StreamAssistantGeneratedFilePayload,
  StreamAssistantSourcePayload,
  StreamToolMetadataPayload,
  StreamToolProgressPayload,
  StreamToolResultEffects,
  ToolCallBlock,
  ToolCategoryId,
  UserActionCard,
} from '@velaros-ai/agent/protocol'
import { isConversationTurnInputMessage } from '@velaros-ai/agent/protocol'
import { isEmpty, isNumber, isPresent, Log, optionalWhen } from '@velaros-ai/core'

import type {
  ProductConversationContentBlock,
  ProductConversationFlaggedTaskSuggestion,
  ProductConversationScheduledTaskProposal,
  ProductConversationSystemToolInstallSuggestion,
} from '@shared/conversation/ProductConversation'
import type { ChatSession } from '@hooks/chat'
import { createLocalStorageJsonStore, normalizeLocalStorageBooleanFlag } from '@utils/storage'
import { projectProductConversationNotice } from '@/runtime/conversation/projectProductConversationNotice'

import { appendTraceEvent, createTraceEvent } from '../session/chatSessionState'
import { attachWidgetArtifactSnapshot } from '../session/chatSessionWidgetArtifacts'

import { appendAssistantBlock } from './chatStreamMessage.shared'
import { clearConnectionRetryState } from './chatStreamRuntime.shared'

type ContentBlock = ProductConversationContentBlock

/** 自动批准类提示卡片全局只展示一次（跨会话），后续静默丢弃对应 notice。 */
const LS_SUPPRESS_CAPABILITY_AUTO_APPROVAL_NOTICE =
  'velaros-desktop.chat.suppress-capability-auto-approval-notice.v1'
const log = Log.tag('chat-stream-tool-state')
const suppressCapabilityAutoApprovalNoticeStore = createLocalStorageJsonStore<boolean>({
  key: LS_SUPPRESS_CAPABILITY_AUTO_APPROVAL_NOTICE,
  fallback: false,
  normalize: normalizeLocalStorageBooleanFlag,
  log,
  readErrorMessage: '读取自动批准提示抑制状态失败，按未抑制处理',
  writeErrorLevel: 'debug',
  writeErrorMessage: '写入自动批准提示抑制状态失败，忽略浏览器存储异常',
})

/**
 * 单会话内证据账本的保留上限。
 *
 * 一次普通聊天轮次通常只产几条到十几条证据；保留 100 条意味着大约
 * 5 到 10 个轮次的工具历史。再多就会让通信流量（每次压缩都全量回传给
 * 主进程）膨胀，也会让选证据时遍历变贵。
 *
 * 超出上限时按 importance / lifecycle 优先保留：pinned > high > 其它；
 * 同档按写入顺序丢最老的。这避免了简单 FIFO 把"最关键的 read snapshot"提前
 * 丢掉、却保留一堆 active 状态的低重要度 evidence 这种倒挂场景。
 */
const EvidenceLedgerRetentionLimit = 100
const ToolProgressMaxChars = 8000
const ToolProgressTruncatedSuffix = '\n...'

function limitToolProgress(value: string): string {
  if (value.length <= ToolProgressMaxChars) return value

  return `${value.slice(0, ToolProgressMaxChars - ToolProgressTruncatedSuffix.length).trimEnd()}${ToolProgressTruncatedSuffix}`
}

function selectEvidencePriority(record: ChatContextEvidenceRecord): number {
  switch (record.importance) {
    case 'pinned':
      return 0
    case 'high':
      return 1
    default:
      break
  }
  if (record.lifecycle === 'pinned' || record.lifecycle === 'reread-required') return 2
  return 3
}

function appendAndCapEvidenceLedger(
  existing: ChatContextEvidenceRecord[] | undefined,
  incoming: readonly ChatContextEvidenceRecord[]
): ChatContextEvidenceRecord[] {
  const merged = [...(existing ?? []), ...incoming]
  if (merged.length <= EvidenceLedgerRetentionLimit) return merged
  // 用 (优先级, 插入序) 复合排序找出留下的 N 条——优先级数越小越先保留，
  // 同档按入场顺序保留最新的；然后回到原始 index 序输出，保留时间语义，
  // 避免下游的"最近 K 条"语义被打乱。
  const indexed = merged.map((record, index) => ({ record, index }))
  const survivors = [...indexed]
    .sort((left, right) => {
      const priorityDiff =
        selectEvidencePriority(left.record) - selectEvidencePriority(right.record)
      if (priorityDiff !== 0) return priorityDiff
      return right.index - left.index
    })
    .slice(0, EvidenceLedgerRetentionLimit)
  return survivors.sort((left, right) => left.index - right.index).map((entry) => entry.record)
}

function isNoticeGloballySuppressed(): boolean {
  return suppressCapabilityAutoApprovalNoticeStore.read()
}

function markNoticeGloballyShown(): void {
  suppressCapabilityAutoApprovalNoticeStore.write(true)
}

// ─── 重复卡片去重 ─────────────────────────────────────────────────────────────

function hasShownSystemToolSuggestion(
  session: ChatSession,
  suggestion: ProductConversationSystemToolInstallSuggestion
): boolean {
  return session.messages.some((message) =>
    message.blocks.some(
      (block) =>
        block.type === 'system-tool-install-suggestion' && block.suggestion.id === suggestion.id
    )
  )
}

function hasShownScheduledTaskProposal(
  session: ChatSession,
  proposal: ProductConversationScheduledTaskProposal
): boolean {
  return session.messages.some((message) =>
    message.blocks.some(
      (block) => block.type === 'scheduled-task-proposal' && block.proposal.id === proposal.id
    )
  )
}

function hasShownFlaggedTaskSuggestion(
  session: ChatSession,
  suggestion: ProductConversationFlaggedTaskSuggestion
): boolean {
  return session.messages.some((message) =>
    message.blocks.some(
      (block) => block.type === 'flagged-task' && block.suggestion.id === suggestion.id
    )
  )
}

function hasShownCapabilityAutoApprovalNotice(session: ChatSession): boolean {
  return session.messages.some((message) =>
    message.blocks.some((block) => block.type === 'capability-auto-approval')
  )
}

function hasShownUserActionCard(session: ChatSession, card: UserActionCard): boolean {
  return session.messages.some((message) =>
    message.blocks.some((block) => block.type === 'user-action-card' && block.card.id === card.id)
  )
}

function hasAssistantGeneratedFile(session: ChatSession, id: string): boolean {
  return session.messages.some((message) =>
    message.blocks.some((block) => block.type === 'assistant-generated-file' && block.id === id)
  )
}

function hasAssistantSource(session: ChatSession, source: StreamAssistantSourcePayload): boolean {
  return session.messages.some((message) =>
    message.blocks.some(
      (block) =>
        block.type === 'assistant-source' && (block.id === source.id || block.url === source.url)
    )
  )
}

// ─── 工具块辅助 ───────────────────────────────────────────────────────────────

function hasToolCallBlockInCurrentTurn(session: ChatSession, toolCallId: string): boolean {
  const lastUserIndex = session.messages.findLastIndex(isConversationTurnInputMessage)
  const currentTurnMessages =
    lastUserIndex >= 0 ? session.messages.slice(lastUserIndex + 1) : session.messages

  return currentTurnMessages.some((message) =>
    message.blocks.some((block) => block.type === 'tool-call' && block.toolCallId === toolCallId)
  )
}

function dedupeToolCallBlocks(
  blocks: ProductConversationContentBlock[]
): ProductConversationContentBlock[] {
  const deduped: ProductConversationContentBlock[] = []
  const seenIndexes = new Map<string, number>()

  blocks.forEach((block) => {
    if (block.type !== 'tool-call') {
      deduped.push(block)
      return
    }

    const existingIndex = seenIndexes.get(block.toolCallId)
    if (isNumber(existingIndex)) {
      deduped[existingIndex] = block
      return
    }

    seenIndexes.set(block.toolCallId, deduped.length)
    deduped.push(block)
  })

  return deduped
}

// ─── 导出函数 ─────────────────────────────────────────────────────────────────

export function applyToolCallToSession(
  session: ChatSession,
  payload: {
    toolCallId: string
    toolName: string
    args: Record<string, any>
    categoryId?: ToolCategoryId
  }
): ChatSession {
  const startedAt = Date.now()
  const toolBlock: ToolCallBlock = {
    type: 'tool-call',
    toolCallId: payload.toolCallId,
    toolName: payload.toolName,
    args: payload.args,
    categoryId: payload.categoryId,
    isRunning: true,
    startedAt,
  }

  if (hasToolCallBlockInCurrentTurn(session, payload.toolCallId)) return session

  const nextSession = clearConnectionRetryState(appendAssistantBlock(session, toolBlock))
  const phasedSession = {
    ...nextSession,
    runtime: {
      ...nextSession.runtime,
      teamPhase: 'executing-tool' as const,
    },
  }

  const activeTurn = session.runtime.activeTurn
  const turnPayload = !isPresent(activeTurn) ? {} : { turn: activeTurn }

  return {
    ...phasedSession,
    trace: appendTraceEvent(
      session.trace,
      createTraceEvent('tool-start', {
        ...turnPayload,
        toolCallId: payload.toolCallId,
        toolName: payload.toolName,
        args: payload.args,
      })
    ),
  }
}

/**
 * 用户中断或上游中止流时，将仍标记为进行中的工具块收尾，避免 UI 长期显示「执行中」绿点。
 * 不覆盖已有 `error`；无说明时不强行写入 `error`，以免误标为失败（仅清除运行态）。
 */
export function markRunningToolCallsFinishedOnInterrupt(
  session: ChatSession,
  interruptDetail: string
): ChatSession {
  const finishedAt = Date.now()
  const detail = interruptDetail.trim()

  return {
    ...session,
    messages: session.messages.map((message) => ({
      ...message,
      blocks: dedupeToolCallBlocks(
        message.blocks.map((block): ContentBlock => {
          if (block.type !== 'tool-call' || !block.isRunning) return block

          return {
            ...block,
            isRunning: false,
            finishedAt,
            // 已有 error 不覆盖；中断说明为空时也不写——写空串会把「被中断」误显示成「失败」。
            error: optionalWhen(!block.error && !!detail, detail),
          }
        })
      ),
    })),
  }
}

export function applyToolProgressToSession(
  session: ChatSession,
  payload: StreamToolProgressPayload
): ChatSession {
  if (!payload.chunk) return session
  let changed = false

  const messages = session.messages.map((message) => {
    let messageChanged = false
    const blocks = message.blocks.map((block): ContentBlock => {
      if (block.type !== 'tool-call' || block.toolCallId !== payload.toolCallId) return block

      messageChanged = true
      changed = true
      return {
        ...block,
        progress: limitToolProgress(`${block.progress ?? ''}${payload.chunk}`),
      } satisfies ToolCallBlock
    })

    return messageChanged ? { ...message, blocks } : message
  })

  if (!changed) return session

  return {
    ...session,
    updatedAt: Date.now(),
    messages,
  }
}

export function applyToolMetadataToSession(
  session: ChatSession,
  payload: StreamToolMetadataPayload
): ChatSession {
  const title = payload.title?.trim()
  const metadata = payload.metadata
  if (!title && !metadata) return session

  let changed = false
  const messages = session.messages.map((message) => {
    let messageChanged = false
    const blocks = message.blocks.map((block): ContentBlock => {
      if (block.type !== 'tool-call' || block.toolCallId !== payload.toolCallId) return block

      messageChanged = true
      changed = true
      return {
        ...block,
        title: title || block.title,
        metadata: metadata ?? block.metadata,
      } satisfies ToolCallBlock
    })

    return messageChanged ? { ...message, blocks } : message
  })

  if (!changed) return session

  return {
    ...session,
    updatedAt: Date.now(),
    messages,
  }
}

export function applyToolResultToSession(
  session: ChatSession,
  payload: {
    toolCallId: string
    result: any
    error?: string
    /** 后端计算的副作用语义，前端直接使用，不再解析结果 */
    effects?: StreamToolResultEffects
    evidence?: ChatContextEvidenceRecord[]
    modelImage?: ToolCallBlock['modelImage']
  }
): ChatSession {
  const finishedAt = Date.now()
  const latestTraceMatch = [...session.trace]
    .reverse()
    .find((event) => event.toolCallId === payload.toolCallId)
  const toolName = latestTraceMatch?.toolName
  const effects = payload.effects ?? {}

  const shouldRefreshWorkspace =
    !payload.error && !!(effects.contextInvalidated || effects.resourceChanged)
  const nextTurn = latestTraceMatch?.turn ?? session.runtime.activeTurn
  const turnPayload = !isPresent(nextTurn) ? {} : { turn: nextTurn }
  // 旧实现：`slice(-100)` 简单 FIFO，可能把 turn 早期的关键 pinned/high evidence
  // 提前丢掉，留下后期一堆 active 状态的低重要度 evidence。
  // 现改用 `appendAndCapEvidenceLedger`，超容量时按 importance/lifecycle 优先级
  // 丢低位 evidence，保留 pinned/high，并保持时间序。详见同文件常量注释。
  const nextEvidenceLedger =
    payload.evidence && !isEmpty(payload.evidence)
      ? appendAndCapEvidenceLedger(session.runtime.evidenceLedger, payload.evidence)
      : (session.runtime.evidenceLedger ?? [])

  return clearConnectionRetryState({
    ...session,
    updatedAt: Date.now(),
    runtime: {
      ...session.runtime,
      evidenceLedger: nextEvidenceLedger,
    },
    workspaceVersion: shouldRefreshWorkspace
      ? session.workspaceVersion + 1
      : session.workspaceVersion,
    messages: session.messages.map((message) => ({
      ...message,
      blocks: dedupeToolCallBlocks(
        message.blocks.map((block): ContentBlock => {
          if (block.type === 'tool-call' && block.toolCallId === payload.toolCallId) {
            const completedBlock: ToolCallBlock = {
              ...block,
              result: payload.result,
              // 全保真持久化:serializedResult 是 context:recall 的数据源,写入即裁=永久销毁;
              // 模型视图预算在 history 写入/回放 sanitize 收敛。
              serializedResult: serializeToolResultForRecall(payload.result),
              error: payload.error,
              isRunning: false,
              finishedAt,
              effects,
              modelImage: payload.modelImage,
            }

            return attachWidgetArtifactSnapshot({
              sessionId: session.id,
              messageId: message.id,
              block: completedBlock,
              createdAt: message.timestamp,
            })
          }

          return block
        })
      ),
    })),
    trace: appendTraceEvent(
      session.trace,
      createTraceEvent('tool-finish', {
        ...turnPayload,
        toolCallId: payload.toolCallId,
        toolName,
        result: payload.result,
        error: payload.error,
        evidence: payload.evidence,
      })
    ),
  })
}

/**
 * 处理独立 notice 事件（capability-auto-approval / user-action-card /
 * project-auto-approval / system-tool-install），将对应 block 或
 * runtime 更新写入 session。
 */
export function applyNoticeToSession(
  session: ChatSession,
  event: ChatStreamNoticeEvent
): ChatSession {
  const productBlock = projectProductConversationNotice(event.kind, event.payload)
  if (productBlock) {
    switch (productBlock.type) {
      case 'project-auto-approval': {
        const { notice } = productBlock
        if (session.runtime.stickyDockItems.some((item) => item.kind === productBlock.type))
          return session
        return {
          ...session,
          updatedAt: Date.now(),
          runtime: {
            ...session.runtime,
            stickyDockItems: [
              ...session.runtime.stickyDockItems,
              {
                kind: 'project-auto-approval',
                id: `project-auto-approval:${notice.id}`,
                createdAt: notice.approvedAt,
                notice,
              },
            ],
          },
        }
      }
      case 'system-tool-install-suggestion':
        return hasShownSystemToolSuggestion(session, productBlock.suggestion)
          ? session
          : appendAssistantBlock(session, productBlock)
      case 'scheduled-task-proposal':
        return hasShownScheduledTaskProposal(session, productBlock.proposal)
          ? session
          : appendAssistantBlock(session, productBlock)
      case 'flagged-task':
        return hasShownFlaggedTaskSuggestion(session, productBlock.suggestion)
          ? session
          : appendAssistantBlock(session, productBlock)
    }
  }

  switch (event.kind) {
    case 'assistant-generated-file': {
      const file = event.payload as StreamAssistantGeneratedFilePayload
      if (
        !file?.id ||
        !file.mediaType?.trim() ||
        !file.data ||
        !isNumber(file.size) ||
        file.size <= 0 ||
        hasAssistantGeneratedFile(session, file.id)
      )
        return session

      return appendAssistantBlock(session, {
        type: 'assistant-generated-file',
        id: file.id,
        mediaType: file.mediaType,
        data: file.data,
        size: file.size,
        filename: file.filename,
      })
    }

    case 'assistant-source': {
      const source = event.payload as StreamAssistantSourcePayload
      if (
        !source?.id ||
        source.sourceType !== 'url' ||
        !source.url?.trim() ||
        hasAssistantSource(session, source)
      )
        return session

      return appendAssistantBlock(session, {
        type: 'assistant-source',
        id: source.id,
        sourceType: 'url',
        url: source.url,
        title: source.title,
      })
    }

    case 'capability-auto-approval': {
      if (isNoticeGloballySuppressed()) return session
      const notice = event.payload as CapabilityAutoApprovalNotice
      if (!notice?.id || hasShownCapabilityAutoApprovalNotice(session)) return session
      markNoticeGloballyShown()
      return appendAssistantBlock(session, { type: 'capability-auto-approval', notice })
    }

    case 'user-action-card': {
      const card = event.payload as UserActionCard
      if (!card?.id) return session
      if (!card.blocking) {
        const dockId = `user-action-card:${card.id}`
        const sessionWithMessage = hasShownUserActionCard(session, card)
          ? session
          : appendAssistantBlock(session, {
              type: 'user-action-card',
              card,
            })
        if (sessionWithMessage.runtime.stickyDockItems.some((item) => item.id === dockId))
          return sessionWithMessage

        return {
          ...sessionWithMessage,
          updatedAt: Date.now(),
          runtime: {
            ...sessionWithMessage.runtime,
            stickyDockItems: [
              ...sessionWithMessage.runtime.stickyDockItems,
              {
                kind: 'user-action-card',
                id: dockId,
                createdAt: card.createdAt,
                card,
              },
            ],
          },
        }
      }

      if (hasShownUserActionCard(session, card)) return session
      return appendAssistantBlock(session, {
        type: 'user-action-card',
        card,
      })
    }

    default:
      return session
  }
}
