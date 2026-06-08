import {
  type ContextPayloadRecord,
  type ContextPayloadStore,
  type ContextUserTextRecord,
  createContextPayloadRef,
  createContextUserTextRef,
} from '@velaros/agent-runtime'

import { AppError } from '@velaros/core/error'
import type {
  ChatSessionWorkspacePayloadSnapshot,
  ChatSessionWorkspaceToolResultPayload,
  SerializedMessage,
} from '@velaros/core/types'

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
 * 将 `agent-runtime` 的 {@link ContextPayloadStore} 接口适配到桌面端 {@link ChatPayloadStore}。
 *
 * ## 为何存在
 * `Context OS` 内容寻址 `payload`（按 `hash` 去重）在 `runtime` 侧是通用抽象；
 * 桌面端实际落盘在各 `session workspace` 的 `payloads/tools/` `blob` 目录。
 * 本适配器做 **`hash` ↔ `ctx-payload:sessionId:hash`** 的双向映射。
 *
 * ## 调用链
 * `agent-runtime context pipeline` → `ContextPayloadStore` → 本适配器 → `ChatPayloadStore`
 *
 * 在 {@link createExecutionRuntime} 中注入 `ToolContextBuilder`。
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
  ): Promise<Nullable<ContextPayloadRecord>> {
    const snapshot = await this.payloadStore.loadSessionPayloads(sessionId)
    const resolved = this.findStoredPayloadByHash(snapshot, hash)

    return resolved ? this.toContextPayloadRecord(snapshot.sessionId, resolved) : null
  }

  /** 批量按 hash 查找；同一 session 只读取一次 payload 快照。 */
  public async findManyByHash(
    sessionId: string,
    hashes: readonly string[]
  ): Promise<Map<string, ContextPayloadRecord>> {
    if (hashes.length === 0) return new Map()

    const snapshot = await this.payloadStore.loadSessionPayloads(sessionId)
    const records = new Map<string, ContextPayloadRecord>()

    for (const hash of new Set(hashes)) {
      const resolved = this.findStoredPayloadByHash(snapshot, hash)
      if (resolved) records.set(hash, this.toContextPayloadRecord(snapshot.sessionId, resolved))
    }

    return records
  }

  /**
   * 写入新的 content-addressed payload；若 hash 已存在则直接返回已有记录（幂等）。
   *
   * 新条目写入 toolResults[payloadRef]，payloadRef 默认为 `ctx-payload:sessionId:hash`。
   */
  public async put(record: ContextPayloadRecord): Promise<ContextPayloadRecord> {
    const [stored] = await this.putMany([record])

    if (!stored) {
      throw new AppError('INVARIANT', 'ChatContextPayloadStoreAdapter.put expected one record')
    }

    return stored
  }

  /** 批量写入 content-addressed payload；同一 session 最多 load 一次、save 一次。 */
  public async putMany(
    records: readonly ContextPayloadRecord[]
  ): Promise<ContextPayloadRecord[]> {
    const results: Array<Nullable<ContextPayloadRecord>> = Array.from(
      { length: records.length },
      () => null
    )
    const indicesBySessionId = new Map<string, number[]>()

    records.forEach((record, index) => {
      const indices = indicesBySessionId.get(record.sessionId) ?? []
      indices.push(index)
      indicesBySessionId.set(record.sessionId, indices)
    })

    for (const [sessionId, indices] of indicesBySessionId) {
      const snapshot = await this.payloadStore.loadSessionPayloads(sessionId)
      let toolResults = snapshot.toolResults
      let hasChanges = false

      for (const index of indices) {
        const record = records[index]
        if (!record) continue

        const workingSnapshot: ChatSessionWorkspacePayloadSnapshot = {
          ...snapshot,
          sessionId,
          toolResults,
        }
        const existing = this.findStoredPayloadByHash(workingSnapshot, record.hash)

        if (existing) {
          results[index] = this.toContextPayloadRecord(workingSnapshot.sessionId, existing)
          continue
        }

        const payloadRef =
          record.payloadRef || createContextPayloadRef(record.sessionId, record.hash)

        if (!hasChanges) {
          toolResults = { ...snapshot.toolResults }
          hasChanges = true
        }

        toolResults[payloadRef] = {
          serializedResult: record.serializedResult,
          displayResult: record.serializedResult,
          toolCallId: record.toolCallId,
          toolName: record.toolName,
          payloadRef,
          hash: record.hash,
        }
        results[index] = {
          ...record,
          payloadRef,
        }
      }

      if (hasChanges) {
        await this.payloadStore.saveSessionPayloads({
          ...snapshot,
          sessionId,
          toolResults,
        })
      }
    }

    return results.map((record) => {
      if (!record) {
        throw new AppError(
          'INVARIANT',
          'ChatContextPayloadStoreAdapter.putMany missed a record'
        )
      }
      return record
    })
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

  public async findUserTextByHash(
    sessionId: string,
    hash: string
  ): Promise<Nullable<ContextUserTextRecord>> {
    const snapshot = await this.payloadStore.loadSessionPayloads(sessionId)
    const payloadRef = createContextUserTextRef(sessionId, hash)
    const direct = snapshot.userMessages[payloadRef]
    if (direct) {
      return this.toContextUserTextRecord(sessionId, payloadRef, hash, direct)
    }

    for (const [key, message] of Object.entries(snapshot.userMessages)) {
      if (key.includes(hash)) {
        return this.toContextUserTextRecord(sessionId, key, hash, message)
      }
    }

    const toolPayload = this.findStoredPayloadByHash(snapshot, hash)
    if (toolPayload?.payload.toolName === '__context_user_text__') {
      return {
        sessionId,
        hash,
        payloadRef: toolPayload.payload.payloadRef || toolPayload.key,
        messageKey: toolPayload.payload.toolCallId || toolPayload.key,
        text: toolPayload.payload.serializedResult,
        chars: toolPayload.payload.serializedResult.length,
        createdAt: 0,
      }
    }

    return null
  }

  public async putUserText(record: ContextUserTextRecord): Promise<ContextUserTextRecord> {
    const [stored] = await this.putUserTextMany([record])
    if (!stored) {
      throw new AppError('INVARIANT', 'ChatContextPayloadStoreAdapter.putUserText expected one record')
    }
    return stored
  }

  public async putUserTextMany(
    records: readonly ContextUserTextRecord[]
  ): Promise<ContextUserTextRecord[]> {
    const results: Array<Nullable<ContextUserTextRecord>> = Array.from(
      { length: records.length },
      () => null
    )
    const indicesBySessionId = new Map<string, number[]>()

    records.forEach((record, index) => {
      const indices = indicesBySessionId.get(record.sessionId) ?? []
      indices.push(index)
      indicesBySessionId.set(record.sessionId, indices)
    })

    for (const [sessionId, indices] of indicesBySessionId) {
      const snapshot = await this.payloadStore.loadSessionPayloads(sessionId)
      let userMessages = snapshot.userMessages
      let toolResults = snapshot.toolResults
      let hasChanges = false

      for (const index of indices) {
        const record = records[index]
        if (!record) continue

        const existing = await this.findUserTextByHash(sessionId, record.hash)
        if (existing) {
          results[index] = existing
          continue
        }

        if (!hasChanges) {
          userMessages = { ...snapshot.userMessages }
          toolResults = { ...snapshot.toolResults }
          hasChanges = true
        }

        userMessages[record.payloadRef] = {
          role: 'user',
          textBlocks: [record.text],
          toolCalls: [],
        }
        toolResults[record.payloadRef] = {
          serializedResult: record.text,
          displayResult: record.text,
          toolCallId: record.messageKey,
          toolName: '__context_user_text__',
          payloadRef: record.payloadRef,
          hash: record.hash,
        }
        results[index] = record
      }

      if (hasChanges) {
        await this.payloadStore.saveSessionPayloads({
          ...snapshot,
          sessionId,
          userMessages,
          toolResults,
        })
      }
    }

    return results.map((record) => {
      if (!record) {
        throw new AppError(
          'INVARIANT',
          'ChatContextPayloadStoreAdapter.putUserTextMany missed a record'
        )
      }
      return record
    })
  }

  private toContextUserTextRecord(
    sessionId: string,
    payloadRef: string,
    hash: string,
    message: SerializedMessage
  ): ContextUserTextRecord {
    return {
      sessionId,
      hash,
      payloadRef,
      messageKey: payloadRef,
      text: message.textBlocks.join('\n'),
      chars: message.textBlocks.join('\n').length,
      createdAt: 0,
    }
  }

  /** 在 snapshot.toolResults 中按 hash 解析存储条目。 */
  private findStoredPayloadByHash(
    snapshot: ChatSessionWorkspacePayloadSnapshot,
    hash: string
  ): Nullable<ResolvedStoredContextPayload> {
    const payloadRef = createContextPayloadRef(snapshot.sessionId, hash)
    const direct = snapshot.toolResults[payloadRef]

    if (direct) return { key: payloadRef, payload: direct }

    for (const [key, payload] of Object.entries(snapshot.toolResults)) {
      if (payload.hash === hash || payload.payloadRef === payloadRef) return { key, payload }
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
