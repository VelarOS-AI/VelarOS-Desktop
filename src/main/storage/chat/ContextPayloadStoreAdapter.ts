import {
  type ContextPayloadRecord,
  type ContextPayloadStore,
  type ContextUserTextRecord,
  createContextPayloadRef,
  createContextUserTextRef,
} from '@velaros-ai/agent'
import type {
  ChatSessionPayloadSnapshot,
  ChatSessionToolResultPayload,
  SerializedMessage,
} from '@velaros-ai/agent/protocol'
import { AppError } from '@velaros-ai/core/error'

import type { ChatPayloadStore } from './PayloadStore'

/** 适配器只需只读 load 与队列内的 mutate，不依赖 PayloadStore 的 sync 路径。 */
type ChatPayloadStoreLike = Pick<
  ChatPayloadStore,
  'loadSessionPayloads' | 'mutateSessionPayloads'
> &
  Partial<Pick<ChatPayloadStore, 'loadToolPayload'>>

/**
 * 用户长文 blob 借用 toolResults 表落盘时的合成 toolName。
 * 它是**这一张表里的判别标记**：`findUserTextByHash` 靠它把用户正文从真工具结果里认出来。
 */
const ContextUserTextToolName = '__context_user_text__'

/**
 * {@link ContextPayloadStore.findByHash} 命中后的内部结构。
 * key 为 toolResults 对象键（可能是 ctx-payload:… 或 toolCallId）。
 */
interface ResolvedStoredContextPayload {
  key: string
  payload: ChatSessionToolResultPayload
}

/**
 * 将 Agent 的 {@link ContextPayloadStore} 接口适配到桌面端 {@link ChatPayloadStore}。
 *
 * ## 为何存在
 * `Context OS` 内容寻址 `payload`（按 `hash` 去重）在 `runtime` 侧是通用抽象；
 * 桌面端实际落盘在各隐藏系统/共享工作区的 `payloads/tools/` `blob` 目录。
 * 本适配器做 **`hash` ↔ `ctx-payload:sessionId:hash`** 的双向映射。
 *
 * ## 调用链
 * `Agent context pipeline` → `ContextPayloadStore` → 本适配器 → `ChatPayloadStore`
 *
 * ## 批量方法的形状不是可选项
 * `ChatPayloadStore` 的粒度是**整包 snapshot**（一次 load 读全会话的消息 + 工具结果 + artifact，
 * 一次 save 重写并 GC 整个 payload 目录）。所以 `putMany`/`putUserTextMany` 必须
 * **按 sessionId 分组 → load 一次 → 在内存快照上累积 → save 一次**：
 * - 在循环里 load，是把 O(1) 变成 O(n) 次全会话读盘；
 * - 在循环里 save，除了慢，还会让每次 GC 只看到半截键集；
 * - 判重若不走**累积后的** working snapshot，就看不见同批次刚写下的邻居，同 hash 会重复落盘。
 *
 * ## `createdAt` 恒为 0
 * 桌面端不持久化 payload 的创建时间（blob 没有这一字段），runtime 侧也只用它排序兜底。
 * 填 0 而不是 `Date.now()`：后者会让「同一条 payload 每次读回都不同」，破坏内容寻址的幂等语义。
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
  public async putMany(records: readonly ContextPayloadRecord[]): Promise<ContextPayloadRecord[]> {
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
      // 读改写整体进串行队列：队列外读快照 → 合并 → 写回，会用**旧键集**跑 GC，把这期间
      // 别的路径刚落盘的 blob 当孤儿删掉（审计 U8）。
      await this.payloadStore.mutateSessionPayloads(sessionId, (snapshot) => {
        let toolResults = snapshot.toolResults
        let hasChanges = false

        for (const index of indices) {
          const record = records[index]
          if (!record) continue

          const workingSnapshot: ChatSessionPayloadSnapshot = {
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

        return hasChanges ? { ...snapshot, sessionId, toolResults } : null
      })
    }

    return results.map((record) => {
      if (!record) {
        throw new AppError('INVARIANT', 'ChatContextPayloadStoreAdapter.putMany missed a record')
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
      .map(([key, payload]) => this.toContextPayloadRecord(snapshot.sessionId, { key, payload }))
  }

  public async findUserTextByHash(
    sessionId: string,
    hash: string
  ): Promise<Nullable<ContextUserTextRecord>> {
    return (await this.findUserTextsByHash(sessionId, [hash])).get(hash) ?? null
  }

  /** 已存长文按内容地址直读；其余条目共用一次快照查找。每次重查盘面，清空后不留陈旧命中。 */
  public async findUserTextsByHash(
    sessionId: string,
    hashes: readonly string[]
  ): Promise<Map<string, ContextUserTextRecord>> {
    const records = new Map<string, ContextUserTextRecord>()
    const missing: string[] = []
    for (const hash of new Set(hashes)) {
      const payloadRef = createContextUserTextRef(sessionId, hash)
      const payload = await this.payloadStore.loadToolPayload?.(sessionId, payloadRef)
      if (payload?.toolName === ContextUserTextToolName && payload.hash === hash) {
        records.set(hash, this.toUserTextFromToolPayload(sessionId, hash, payloadRef, payload))
      } else {
        missing.push(hash)
      }
    }
    if (missing.length === 0) return records

    const snapshot = await this.payloadStore.loadSessionPayloads(sessionId)
    for (const hash of missing) {
      const record = this.findUserTextInSnapshot(snapshot, sessionId, hash)
      if (record) records.set(hash, record)
    }
    return records
  }

  /**
   * 在**已加载的**快照里按 hash 找用户长文。三级查找：直键 → userMessages 键含 hash →
   * toolResults 里带 {@link ContextUserTextToolName} 标记的条目。
   *
   * 之所以劈出这个纯函数：批量写入必须在**同一份内存快照**上判重，否则每条记录各读一次全量
   * payload（一次会话的全部消息 + 工具结果 + artifact），既慢又看不见同批次里刚写下的邻居。
   */
  private findUserTextInSnapshot(
    snapshot: ChatSessionPayloadSnapshot,
    sessionId: string,
    hash: string
  ): Nullable<ContextUserTextRecord> {
    const payloadRef = createContextUserTextRef(sessionId, hash)
    const direct = snapshot.userMessages[payloadRef]
    if (direct) return this.toContextUserTextRecord(sessionId, payloadRef, hash, direct)

    for (const [key, message] of Object.entries(snapshot.userMessages)) {
      if (key.includes(hash)) return this.toContextUserTextRecord(sessionId, key, hash, message)
    }

    const toolPayload = this.findStoredPayloadByHash(snapshot, hash)
    if (toolPayload?.payload.toolName === ContextUserTextToolName)
      return this.toUserTextFromToolPayload(sessionId, hash, toolPayload.key, toolPayload.payload)

    return null
  }

  private toUserTextFromToolPayload(
    sessionId: string,
    hash: string,
    key: string,
    payload: ChatSessionToolResultPayload
  ): ContextUserTextRecord {
    return {
      sessionId,
      hash,
      payloadRef: payload.payloadRef || key,
      messageKey: payload.toolCallId || key,
      text: payload.serializedResult,
      chars: payload.serializedResult.length,
      createdAt: 0,
    }
  }

  public async putUserText(record: ContextUserTextRecord): Promise<ContextUserTextRecord> {
    const [stored] = await this.putUserTextMany([record])
    if (!stored) {
      throw new AppError(
        'INVARIANT',
        'ChatContextPayloadStoreAdapter.putUserText expected one record'
      )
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
      // 同 putMany：读改写必须整体在队列内（审计 U8）。
      await this.payloadStore.mutateSessionPayloads(sessionId, (snapshot) => {
        let userMessages = snapshot.userMessages
        let toolResults = snapshot.toolResults
        let hasChanges = false

        for (const index of indices) {
          const record = records[index]
          if (!record) continue

          const workingSnapshot: ChatSessionPayloadSnapshot = {
            ...snapshot,
            sessionId,
            userMessages,
            toolResults,
          }
          const existing = this.findUserTextInSnapshot(workingSnapshot, sessionId, record.hash)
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
            toolName: ContextUserTextToolName,
            payloadRef: record.payloadRef,
            hash: record.hash,
          }
          results[index] = record
        }

        return hasChanges ? { ...snapshot, sessionId, userMessages, toolResults } : null
      })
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
    snapshot: ChatSessionPayloadSnapshot,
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
