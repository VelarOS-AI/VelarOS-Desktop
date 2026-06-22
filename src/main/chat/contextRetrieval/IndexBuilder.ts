import type { ChatContextEvidenceRecord } from '@velaros/core/types'

import {
  type ChatContextRetrievalIndexSnapshot,
  ChatContextRetrievalIndexVersion,
} from '../../storage/chat/ContextRetrievalIndexStore'
import type { ChatPayloadStore } from '../../storage/chat/PayloadStore'
import type { ChatStateStore } from '../../storage/chat/StateStore'
import { chatSearchMessages } from '../search/Messages'
import { chatSearchText } from '../search/Text'

import { contextRetrievalReferences } from './References'

/**
 * loadSessionContextSnapshot 的精简形状，仅索引构建需要 evidenceLedger。
 */
interface SessionContextSnapshotForIndex {
  /** Context OS 压缩视图；evidenceLedger 可能与 runtime ledger 重叠。 */
  contextView: LooseOptional<{
    evidenceLedger?: ChatContextEvidenceRecord[]
  }>
  /** 运行时 evidence 账本。 */
  evidenceLedger: ChatContextEvidenceRecord[]
}

/**
 * 构建单会话**检索索引快照** {@link ChatContextRetrievalIndexSnapshot}。
 *
 * ## 为何需要索引
 * `history` / `terminal` 搜索若每次全量读 `messages` + `payloads` + 扫 `JSON`，延迟高。
 * 索引预计算 `searchableText`、`log`/`artifactReferences`、`evidence` 列表，落盘后可 `loadFresh`。
 *
 * ## `Handle` 约定（与 `PayloadReader` 一致）
 * | 类型 | `handleId` 格式 | 解析方式 |
 * |------|---------------|----------|
 * | 消息 | `message:{index}` | `messages[index]` |
 * | 工具 | `tool:{toolCallId}` | `toolResults[toolCallId]` |
 * | 内容寻址 | `ctx-payload:{hash}` | `toolResults` 键或 `payloadRef` 匹配 |
 *
 * 每 {@link ChatContextRetrievalService} 实例一个 `Builder`。
 */
class ContextRetrievalIndexBuilder {
  /** 索引内 serializedResult 截断上限（仅影响 searchableText，非 retrieve 全文）。 */
  private readonly indexedToolResultChars = 12_000
  /** 索引内 displayResult stringify 上限。 */
  private readonly indexedToolDisplayChars = 4_000

  constructor(
    private readonly payloadStore: ChatPayloadStore,
    private readonly stateStore: ChatStateStore
  ) {}

  /**
   * 构建并返回完整索引快照（caller 负责 indexStore.save）。
   *
   * 并行加载：
   * - stateStore.loadSessionMessages
   * - payloadStore.loadSessionPayloads
   * - loadSessionContextSnapshotForIndex（可选 API）
   *
   * evidence = contextView.evidenceLedger ∪ runtime evidenceLedger，按 id 去重。
   */
  public async build(
    sessionId: string,
    workspaceContextId?: LooseOptional<string>
  ): Promise<ChatContextRetrievalIndexSnapshot> {
    const [messages, payloads, contextSnapshot] = await Promise.all([
      this.stateStore.loadSessionMessages(sessionId, workspaceContextId),
      this.payloadStore.loadSessionPayloads(sessionId),
      this.loadSessionContextSnapshotForIndex(sessionId, workspaceContextId),
    ])
    const evidence = this.dedupeEvidence([
      ...(contextSnapshot.contextView?.evidenceLedger ?? []),
      ...contextSnapshot.evidenceLedger,
    ])
    const visibleToolCallIds = workspaceContextId?.trim()
      ? new Set(
          messages.flatMap((message) =>
            chatSearchMessages
              .getMessageToolBlocks(message)
              .map((block) => block.toolCallId)
          )
        )
      : null

    return {
      version: ChatContextRetrievalIndexVersion,
      sessionId,
      builtAt: Date.now(),
      sourceFingerprint: {
        stateMtimeMs: null,
        payloadMtimeMs: null,
        payloadFingerprint: null,
      },
      messages: messages.map((message, index) => {
        const { text, searchableText, toolNames } = chatSearchMessages.buildMessageSearchIndex(message)

        return {
          handleId: `message:${index}`,
          messageId: message.id,
          messageIndex: index,
          role: message.role,
          timestamp: message.timestamp,
          text,
          searchableText,
          summary: chatSearchText.truncate(text || `${message.role} message`, 240),
          toolNames,
        }
      }),
      toolPayloads: Object.entries(payloads.toolResults)
        .filter(([storageKey, payload]) => {
          if (!visibleToolCallIds) return true

          const toolCallId = payload.toolCallId ?? storageKey
          return visibleToolCallIds.has(toolCallId)
        })
        .map(([storageKey, payload]) => {
          const payloadRef = payload.payloadRef ?? (storageKey.startsWith('ctx-payload:')
            ? storageKey
            : null)
          const toolCallId = payload.toolCallId ?? storageKey

          return {
            handleId: payloadRef ?? `tool:${toolCallId}`,
            toolCallId,
            searchableText: [
              toolCallId,
              payloadRef,
              payload.toolName,
              chatSearchText.truncate(
                payload.serializedResult,
                this.indexedToolResultChars
              ),
              chatSearchText.stringifyPayload(
                payload.displayResult,
                this.indexedToolDisplayChars
              ),
            ].filter((item): item is string => Boolean(item)).join('\n'),
            logReferences: contextRetrievalReferences.collectReferencedLogPaths(
              payload.serializedResult,
              payload.displayResult
            ),
            artifactReferences: contextRetrievalReferences.collectReferencedArtifactPaths(
              payload.serializedResult,
              payload.displayResult
            ),
          }
        }),
      evidence,
    }
  }

  /**
   * 加载 Context OS snapshot；StateStore 未实现 loadSessionContextSnapshot 时返回空 ledger。
   * 使用 duck typing，避免强依赖具体 Store 实现。
   */
  private async loadSessionContextSnapshotForIndex(
    sessionId: string,
    workspaceContextId?: LooseOptional<string>
  ): Promise<SessionContextSnapshotForIndex> {
    const maybeStateStore = this.stateStore as {
      loadSessionContextSnapshot?: (
        sessionId: string,
        workspaceContextId?: LooseOptional<string>
      ) => Promise<SessionContextSnapshotForIndex>
    }
    if (!isFunction(maybeStateStore.loadSessionContextSnapshot)) return {
        contextView: null,
        evidenceLedger: [],
      }

    const snapshot = await maybeStateStore.loadSessionContextSnapshot(sessionId, workspaceContextId)
    return {
      contextView: snapshot.contextView,
      evidenceLedger: isArray(snapshot.evidenceLedger) ? snapshot.evidenceLedger : [],
    }
  }

  /**
   * 按 evidence.id 去重，保留首次出现顺序，但内容以后出现的记录为准。
   * contextView 里的 compacted evidence 可能早于 runtime ledger，后者代表更新鲜的运行时事实。
   */
  private dedupeEvidence(
    records: ChatContextEvidenceRecord[]
  ): ChatContextEvidenceRecord[] {
    const deduped = new Map<string, ChatContextEvidenceRecord>()

    for (const record of records) {
      if (!record.id) continue

      deduped.set(record.id, record)
    }

    return [...deduped.values()]
  }
}

export { ContextRetrievalIndexBuilder }
