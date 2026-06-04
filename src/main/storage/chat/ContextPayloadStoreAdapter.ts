import {
  type ContextPayloadRecord,
  type ContextPayloadStore,
  createContextPayloadRef,
} from '@velaros/agent-runtime'

import type {
  ChatSessionWorkspacePayloadSnapshot,
  ChatSessionWorkspaceToolResultPayload,
} from '@shared/types'

import type { ChatPayloadStore } from './PayloadStore'

/** 适配器只需 load/save，不依赖 PayloadStore 的 sync 路径。 */
type ChatPayloadStoreLike = Pick<
  ChatPayloadStore,
  'loadSessionPayloads' | 'saveSessionPayloads'
>

/**
 * {@link ContextPayloadStore.findByHash} 命中后的内部结构。
 * key 为 toolResults 对象键（可能是 ctx-payload:… 或 toolCallId）。
 */
interface ResolvedStoredContextPayload {
  key: string
  payload: ChatSessionWorkspaceToolResultPayload
}

/**
 * 将 agent-runtime 的 {@link ContextPayloadStore} 接口适配到桌面端 {@link ChatPayloadStore}。
 *
 * ## 为何存在
 * Context OS 内容寻址 payload（按 hash 去重）在 runtime 侧是通用抽象；
 * 桌面端实际落盘在各 session workspace 的 `payloads/tools/` blob 目录。
 * 本适配器做 **hash ↔ ctx-payload:sessionId:hash** 的双向映射。
 *
 * ## 调用链
 * agent-runtime context pipeline → ContextPayloadStore → 本适配器 → ChatPayloadStore
 *
 * 在 {@link createExecutionRuntime} 中注入 ToolContextBuilder。
 */
class ChatContextPayloadStoreAdapter implements ContextPayloadStore {
  public constructor(private readonly payloadStore: ChatPayloadStoreLike) {}

  /**
   * 按内容 hash 查找已存储的 context payload。
   *
   * 查找顺序：
   * 1. 直键 `createContextPayloadRef(sessionId, hash)`
   * 2. 遍历 toolResults 匹配 payload.hash 或 payloadRef
   */
  public async findByHash(
    sessionId: string,
    hash: string
  ): Promise<ContextPayloadRecord | null> {
    const snapshot = await this.payloadStore.loadSessionPayloads(sessionId)
    const resolved = this.findStoredPayloadByHash(snapshot, hash)

    return resolved ? this.toContextPayloadRecord(snapshot.sessionId, resolved) : null
  }

  /**
   * 写入新的 content-addressed payload；若 hash 已存在则直接返回已有记录（幂等）。
   *
   * 新条目写入 toolResults[payloadRef]，payloadRef 默认为 `ctx-payload:sessionId:hash`。
   */
  public async put(record: ContextPayloadRecord): Promise<ContextPayloadRecord> {
    const snapshot = await this.payloadStore.loadSessionPayloads(record.sessionId)
    const existing = this.findStoredPayloadByHash(snapshot, record.hash)

    if (existing) {
      return this.toContextPayloadRecord(snapshot.sessionId, existing)
    }

    const payloadRef = record.payloadRef || createContextPayloadRef(record.sessionId, record.hash)
    const nextSnapshot: ChatSessionWorkspacePayloadSnapshot = {
      ...snapshot,
      sessionId: record.sessionId,
      toolResults: {
        ...snapshot.toolResults,
        [payloadRef]: {
          serializedResult: record.serializedResult,
          displayResult: record.serializedResult,
          toolCallId: record.toolCallId,
          toolName: record.toolName,
          payloadRef,
          hash: record.hash,
        },
      },
    }

    await this.payloadStore.saveSessionPayloads(nextSnapshot)

    return {
      ...record,
      payloadRef,
    }
  }

  /**
   * 列出会话内所有带 payloadRef + hash 的 content-addressed 工具结果。
   * 不含纯 toolCallId 键、无 hash 的条目。
   */
  public async listForSession(sessionId: string): Promise<ContextPayloadRecord[]> {
    const snapshot = await this.payloadStore.loadSessionPayloads(sessionId)

    return Object.entries(snapshot.toolResults)
      .filter(([, payload]) => Boolean(payload.payloadRef && payload.hash))
      .map(([key, payload]) =>
        this.toContextPayloadRecord(snapshot.sessionId, { key, payload })
      )
  }

  /** 在 snapshot.toolResults 中按 hash 解析存储条目。 */
  private findStoredPayloadByHash(
    snapshot: ChatSessionWorkspacePayloadSnapshot,
    hash: string
  ): ResolvedStoredContextPayload | null {
    const payloadRef = createContextPayloadRef(snapshot.sessionId, hash)
    const direct = snapshot.toolResults[payloadRef]

    if (direct) {
      return { key: payloadRef, payload: direct }
    }

    for (const [key, payload] of Object.entries(snapshot.toolResults)) {
      if (payload.hash === hash || payload.payloadRef === payloadRef) {
        return { key, payload }
      }
    }

    return null
  }

  /** 将磁盘 payload 转为 runtime ContextPayloadRecord（createdAt 桌面端不持久化，填 0）。 */
  private toContextPayloadRecord(
    sessionId: string,
    resolved: ResolvedStoredContextPayload
  ): ContextPayloadRecord {
    const payloadRef = resolved.payload.payloadRef || resolved.key
    const hash = resolved.payload.hash || payloadRef.split(':').at(-1) || ''

    return {
      sessionId,
      hash,
      payloadRef,
      toolCallId: resolved.payload.toolCallId || resolved.key,
      toolName: resolved.payload.toolName || 'unknown',
      serializedResult: resolved.payload.serializedResult,
      chars: resolved.payload.serializedResult.length,
      createdAt: 0,
    }
  }
}

export { ChatContextPayloadStoreAdapter }
