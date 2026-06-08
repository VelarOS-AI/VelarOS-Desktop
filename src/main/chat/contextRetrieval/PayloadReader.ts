
import type {
  ChatContextEvidenceRecord,
  ChatContextRetrievedPayload,
  ChatMessage,
  ChatSessionWorkspacePayloadSnapshot,
  ChatSessionWorkspaceToolResultPayload,
  SerializedMessage,
} from '@velaros/core/types'

import type { ChatPayloadStore } from '../../storage/chat/PayloadStore'
import type { ChatStateStore } from '../../storage/chat/StateStore'

import { chatSearchMessages } from '../search/Messages'
import { type ContextRetrievalReferenceReader } from './ReferenceReader'
import { contextRetrievalReferences } from './References'
import { chatSearchText } from '../search/Text'

/**
 * resolveToolPayload 成功后的内部结构。
 */
interface ResolvedToolPayload {
  payload: ChatSessionWorkspaceToolResultPayload
  /** toolResults 对象中的键（可能是 toolCallId 或 ctx-payload:…）。 */
  storageKey: string
  toolCallId: Nullable<string>
  payloadRef: Nullable<string>
}

interface DirectToolPayloadLookupResult {
  checked: boolean
  payload: Nullable<ChatSessionWorkspaceToolResultPayload>
}

/**
 * 按 **`handle`** 从隐藏系统工作区解析并展开 `payload` 正文。
 *
 * ## `Handle` 路由（{@link ChatContextRetrievalService.retrieveContextPayload}）
 * | 前缀 | 方法 | 数据来源 |
 * |------|------|----------|
 * | `tool:` | `retrieveToolPayload` | `payloadStore.toolResults` |
 * | `ctx-payload:` | `retrieveToolPayload` | 内容寻址键 / `payloadRef` |
 * | `message:` | `retrieveMessagePayload` | `stateStore.messages[index]` |
 *
 * ## 工具 `payload` 展开顺序
 * 1. `resolveToolPayload` 定位存储条目
 * 2. 再次 `collectReferenced*`（与索引 `build` 一致，应对索引 `stale`）
 * 3. `ReferenceReader` 读盘日志/`artifact`
 * 4. 按是否有引用分配 `maxChars` 预算，拼接 `content`
 *
 * 每 `Service` 实例一个 `PayloadReader`。
 */
class ContextRetrievalPayloadReader {
  /** handle 前缀：按 toolCallId 寻址，如 `tool:abc-123`。 */
  private readonly toolPayloadHandlePrefix = 'tool:'
  /** handle 前缀：按内容 hash 寻址，如 `ctx-payload:sha256:…`。 */
  private readonly contentAddressedPayloadRefPrefix = 'ctx-payload:'

  constructor(
    private readonly payloadStore: ChatPayloadStore,
    private readonly stateStore: ChatStateStore,
    private readonly referenceReader: ContextRetrievalReferenceReader
  ) {}

  /**
   * 从 `Context OS` `evidence` 记录推断后续 `retrieve` 用的 `handle`。
   *
   * - `fullPayloadRef` 已是 `tool:` / `ctx-payload:` → 原样返回
   * - 否则若有 `toolCallId` → `tool:{toolCallId}`
   * - 否则 `null`（`readEvidence` 仍返回 `excerpt`，但无 `payloadHandleId`）
   */
  public resolveEvidencePayloadHandle(evidence: ChatContextEvidenceRecord): LooseOptional<string> {
    if (
      evidence.fullPayloadRef?.startsWith(this.toolPayloadHandlePrefix) ||
      evidence.fullPayloadRef?.startsWith(this.contentAddressedPayloadRefPrefix)
    ) return evidence.fullPayloadRef

    return evidence.toolCallId ? `${this.toolPayloadHandlePrefix}${evidence.toolCallId}` : null
  }

  /**
   * 展开工具结果 payload 为 agent 可读的大段文本。
   *
   * @param input.sessionId 会话 id
   * @param input.handleId `tool:*` 或 `ctx-payload:*`
   * @param input.retrievalScopeId 写入 metadata，区分重复 retrieve 范围
   * @param input.maxChars 总 content 字符预算（已 clamp）
   * @param input.repeated 本 scope 内是否第 2+ 次 retrieve 同一 handle
   * @param input.retrievalCount 累计 retrieve 次数
   *
   * ### maxChars 预算（存在 log/artifact 引用时）
   * - serializedResult：42%
   * - displayResult：16%
   * - 读盘日志：35%（在 readReferencedLogs 传入）
   * - artifact preview 在 readReferencedArtifactManifests 内单独限额
   * 无引用时 serialized 占满，display 占一半。
   */
  public async retrieveToolPayload(input: {
    sessionId: string
    handleId: string
    retrievalScopeId: string
    maxChars: number
    repeated: boolean
    retrievalCount: number
  }): Promise<ChatContextRetrievedPayload> {
    const resolved = await this.resolveToolPayload(input.sessionId, input.handleId)

    if (!resolved) return {
        handleId: input.handleId,
        sessionId: input.sessionId,
        found: false,
        kind: 'tool-result',
        content: null,
        repeated: input.repeated,
        retrievalCount: input.retrievalCount,
        warning: '未在隐藏系统工作区 payload 存储中找到工具 payload。',
        metadata: this.buildMissingToolPayloadMetadata(input.handleId),
      }
    const { payload, toolCallId, payloadRef, storageKey } = resolved

    const logReferences = contextRetrievalReferences.collectReferencedLogPaths(
      payload.serializedResult,
      payload.displayResult
    )
    const logSnippets = await this.referenceReader.readReferencedLogs(
      logReferences,
      Math.max(1_000, Math.floor(input.maxChars * 0.35))
    )
    const artifactReferences = contextRetrievalReferences.collectReferencedArtifactPaths(
      payload.serializedResult,
      payload.displayResult
    )
    const artifactManifests =
      await this.referenceReader.readReferencedArtifactManifests(artifactReferences)
    const hasReferences = !logSnippets.isEmpty || !artifactManifests.isEmpty
    const serializedBudget = hasReferences
      ? Math.max(1_000, Math.floor(input.maxChars * 0.42))
      : input.maxChars
    const displayBudget = hasReferences
      ? Math.max(1_000, Math.floor(input.maxChars * 0.16))
      : Math.max(1_000, Math.floor(input.maxChars / 2))
    const content = [
      toolCallId ? `toolCallId: ${toolCallId}` : null,
      payload.toolName ? `toolName: ${payload.toolName}` : null,
      payloadRef ? `payloadRef: ${payloadRef}` : null,
      'serializedResult:',
      chatSearchText.truncate(payload.serializedResult, serializedBudget),
      'displayResult:',
      chatSearchText.stringifyPayload(payload.displayResult, displayBudget),
      !logSnippets.isEmpty
        ? `referencedLogs:\n${this.referenceReader.formatLogSnippets(logSnippets)}`
        : null,
      !artifactManifests.isEmpty
        ? `referencedArtifacts:\n${this.referenceReader.formatArtifactManifests(artifactManifests)}`
        : null,
    ]
      .filter((item): item is string => Boolean(item))
      .join('\n')

    return {
      handleId: input.handleId,
      sessionId: input.sessionId,
      found: true,
      kind: 'tool-result',
      content,
      repeated: input.repeated,
      retrievalCount: input.retrievalCount,
      warning: input.repeated
        ? '当前执行范围内已检索过该 handle；请先使用已返回内容，避免重复检索。'
        : null,
      metadata: {
        toolCallId,
        payloadRef,
        storageKey,
        hash: toNullable(payload.hash),
        retrievalScopeId: input.retrievalScopeId,
        referencedLogs: logSnippets.map((snippet) => ({
          path: snippet.path,
          source: snippet.source,
          size: snippet.size,
          truncated: snippet.truncated,
          warning: snippet.warning,
        })),
        referencedArtifacts: artifactManifests.map((artifact) => ({
          path: artifact.path,
          source: artifact.source,
          filename: artifact.filename,
          type: artifact.type,
          size: artifact.size,
          hasPreview: isNotNull(artifact.preview),
          warning: artifact.warning,
        })),
      },
    }
  }

  /**
   * 将 handle 解析为 toolResults 中的具体条目。
   *
   * 1. `tool:{id}` → 直接读取单个 tool blob，避免扫描整包 payload
   * 2. `ctx-payload:…` → 先直键读取，再退回 snapshot 遍历 payloadRef 匹配
   * 3. 其它前缀 → null
   */
  private async resolveToolPayload(
    sessionId: string,
    handleId: string
  ): Promise<Nullable<ResolvedToolPayload>> {
    if (handleId.startsWith(this.toolPayloadHandlePrefix)) {
      const toolCallId = handleId.slice(this.toolPayloadHandlePrefix.length)
      const directLookup = await this.loadDirectToolPayload(sessionId, toolCallId)
      if (directLookup.checked) return directLookup.payload
        ? {
            payload: directLookup.payload,
            storageKey: toolCallId,
            toolCallId,
            payloadRef: toNullable(directLookup.payload.payloadRef),
          }
        : null
    }

    if (handleId.startsWith(this.contentAddressedPayloadRefPrefix)) {
      const directLookup = await this.loadDirectToolPayload(sessionId, handleId)
      if (directLookup.payload) return {
          payload: directLookup.payload,
          storageKey: handleId,
          toolCallId: toNullable(directLookup.payload.toolCallId),
          payloadRef: directLookup.payload.payloadRef ?? handleId,
        }
    }

    const snapshot = await this.payloadStore.loadSessionPayloads(sessionId)
    return this.resolveToolPayloadFromSnapshot(snapshot, handleId)
  }

  private async loadDirectToolPayload(
    sessionId: string,
    storageKey: string
  ): Promise<DirectToolPayloadLookupResult> {
    const directLoader = (this.payloadStore as {
      loadToolPayload?: (
        sessionId: string,
        key: string
      ) => Promise<Nullable<ChatSessionWorkspaceToolResultPayload>>
    }).loadToolPayload
    if (!directLoader) return { checked: false, payload: null }

    return {
      checked: true,
      payload: await directLoader.call(this.payloadStore, sessionId, storageKey),
    }
  }

  private resolveToolPayloadFromSnapshot(
    snapshot: ChatSessionWorkspacePayloadSnapshot,
    handleId: string
  ): Nullable<ResolvedToolPayload> {
    if (handleId.startsWith(this.toolPayloadHandlePrefix)) {
      const toolCallId = handleId.slice(this.toolPayloadHandlePrefix.length)
      const payload = snapshot.toolResults[toolCallId]

      return payload
        ? {
            payload,
            storageKey: toolCallId,
            toolCallId,
            payloadRef: toNullable(payload.payloadRef),
          }
        : null
    }

    if (!handleId.startsWith(this.contentAddressedPayloadRefPrefix)) return null

    const directPayload = snapshot.toolResults[handleId]
    if (directPayload) return {
        payload: directPayload,
        storageKey: handleId,
        toolCallId: toNullable(directPayload.toolCallId),
        payloadRef: directPayload.payloadRef ?? handleId,
      }

    for (const [storageKey, payload] of Object.entries(snapshot.toolResults)) {
      if (payload.payloadRef !== handleId) {
        continue
      }

      return {
        payload,
        storageKey,
        toolCallId: payload.toolCallId ?? (storageKey.startsWith(this.contentAddressedPayloadRefPrefix)
          ? null
          : storageKey),
        payloadRef: handleId,
      }
    }

    return null
  }

  /**
   * found=false 时 metadata 里尽量留下可 debug 的 id 片段。
   */
  private buildMissingToolPayloadMetadata(handleId: string): Record<string, unknown> {
    if (handleId.startsWith(this.toolPayloadHandlePrefix)) return { toolCallId: handleId.slice(this.toolPayloadHandlePrefix.length) }

    if (handleId.startsWith(this.contentAddressedPayloadRefPrefix)) return { payloadRef: handleId }

    return { handleId }
  }

  /**
   * 按 `message:{index}` 展开单条会话消息。
   *
   * content 段：messageIndex、role、timestamp、text、serialized（若有）、toolBlocks 摘要。
   * 最终整体 truncate 到 maxChars。
   */
  public async retrieveMessagePayload(input: {
    sessionId: string
    handleId: string
    retrievalScopeId: string
    maxChars: number
    repeated: boolean
    retrievalCount: number
  }): Promise<ChatContextRetrievedPayload> {
    const rawIndex = input.handleId.slice('message:'.length)
    const index = /^\d+$/u.test(rawIndex) ? Number(rawIndex) : Number.NaN
    if (!Number.isSafeInteger(index) || index < 0) return {
        handleId: input.handleId,
        sessionId: input.sessionId,
        found: false,
        kind: 'message',
        content: null,
        repeated: input.repeated,
        retrievalCount: input.retrievalCount,
        warning: '消息 handle 索引无效。',
      }

    const message = await this.stateStore.loadSessionMessage(input.sessionId, index)
    if (!message) return {
        handleId: input.handleId,
        sessionId: input.sessionId,
        found: false,
        kind: 'message',
        content: null,
        repeated: input.repeated,
        retrievalCount: input.retrievalCount,
        warning: '未在已保存的会话状态中找到该消息。',
        metadata: { index },
      }

    const serialized = await this.loadSerializedMessage(input.sessionId, message)
    const text = chatSearchMessages.getMessageText(message)
    const toolBlocks = chatSearchMessages.getMessageToolBlocks(message)
    const content = [
      `messageIndex: ${index}`,
      `role: ${message.role}`,
      `timestamp: ${message.timestamp}`,
      text ? `text:\n${text}` : null,
      serialized ? `serialized:\n${chatSearchText.stringifyPayload(serialized, input.maxChars)}` : null,
      !toolBlocks.isEmpty
        ? `toolBlocks:\n${chatSearchText.stringifyPayload(
            toolBlocks.map((block) => ({
              toolCallId: block.toolCallId,
              toolName: block.toolName,
              args: block.args,
              error: block.error,
            })),
            Math.max(1_000, Math.floor(input.maxChars / 2))
          )}`
        : null,
    ]
      .filter((item): item is string => Boolean(item))
      .join('\n')

    return {
      handleId: input.handleId,
      sessionId: input.sessionId,
      found: true,
      kind: 'message',
      content: chatSearchText.truncate(content, input.maxChars),
      repeated: input.repeated,
      retrievalCount: input.retrievalCount,
      warning: input.repeated
        ? '当前执行范围内已检索过该 handle；请避免重复检索循环。'
        : null,
      metadata: {
        index,
        messageId: message.id,
        retrievalScopeId: input.retrievalScopeId,
      },
    }
  }

  /**
   * 获取消息的 provider serialized 形态。
   * 1. message.serialized 内联
   * 2. serializedStoredInWorkspace → 从 payload 快照 assistantMessages/userMessages 取
   */
  private async loadSerializedMessage(
    sessionId: string,
    message: ChatMessage
  ): Promise<LooseOptional<SerializedMessage>> {
    if (message.serialized) return message.serialized

    if (!message.serializedStoredInWorkspace) return null

    const snapshot = await this.payloadStore.loadSessionPayloads(sessionId)
    return message.role === 'assistant'
      ? snapshot.assistantMessages[message.id]
      : snapshot.userMessages[message.id]
  }
}

export { ContextRetrievalPayloadReader }
