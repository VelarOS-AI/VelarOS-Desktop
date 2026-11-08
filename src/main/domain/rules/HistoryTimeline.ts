import {
  branchTimelineKey,
  type ChatPersistedMessageEnvelope,
  DEFAULT_ACTIVE_BRANCH_ID,
  isChatPersistedMessageEnvelope,
} from '@velaros/ipc'
import { z } from 'zod'

import { isArray, isEmpty, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { asRecord, readStringScalar } from '@velaros-ai/velaros/core/utils/unknownJsonRecord'

import { userFacingError } from '@shared/UserFacingError'

import {
  createChunkId,
  hashJson,
  MessageChunkSchemaVersion,
  MessageChunkSize,
  SessionStateSchemaVersion,
} from '../../utils/history'
import type {
  MessageChunkRef,
  MessageTimelineRef,
  ParsedSessionSaveInput,
  SessionManifest,
  StoredMessageChunk,
  TimelineSaveInput,
} from '../types/HistoryTypes'

const MessageEnvelopeSchema = z.custom<ChatPersistedMessageEnvelope>(isChatPersistedMessageEnvelope)
const SessionMetadataSchema = z.record(z.string(), z.unknown())
const MessagePagingSchema = z
  .object({
    loadedFromIndex: z.number().int().nonnegative(),
    totalCount: z.number().int().nonnegative(),
  })
  .refine((paging) => paging.loadedFromIndex <= paging.totalCount)
const SessionSaveSnapshotSchema = z
  .object({
    version: z.literal(SessionStateSchemaVersion),
    session: SessionMetadataSchema,
    timelines: z
      .array(
        z.object({
          key: z.string(),
          messages: z.array(MessageEnvelopeSchema),
          messagePaging: MessagePagingSchema.nullish(),
        })
      )
      .length(1),
    workerThreads: z.array(z.unknown()).optional(),
  })
  .refine(
    (snapshot) =>
      snapshot.timelines[0]?.key === branchTimelineKey(resolveActiveBranchId(snapshot.session))
  )

const TimelineRefSchema = z
  .object({
    key: z.string(),
    messageCount: z.number().int().nonnegative(),
    chunks: z.array(
      z.object({
        id: z.string(),
        start: z.number().int().nonnegative(),
        end: z.number().int().positive(),
        count: z.number().int().positive(),
        hash: z.string().regex(/^[a-f0-9]{64}$/u),
      })
    ),
  })
  .refine(
    (timeline) =>
      timeline.chunks.length === Math.ceil(timeline.messageCount / MessageChunkSize) &&
      timeline.chunks.every((chunk, index) => {
        const start = index * MessageChunkSize
        const end = Math.min(start + MessageChunkSize, timeline.messageCount)
        return (
          chunk.id === createChunkId(start) &&
          chunk.start === start &&
          chunk.end === end &&
          chunk.count === end - start
        )
      })
  )
const SessionManifestSchema = z
  .object({
    version: z.literal(SessionStateSchemaVersion),
    savedAt: z.number().nonnegative(),
    sessionId: z.string().min(1),
    activeTimelineKey: z.string(),
    chunkSize: z.literal(MessageChunkSize),
    timelines: z.array(TimelineRefSchema).length(1),
    session: SessionMetadataSchema,
  })
  .refine(
    (manifest) =>
      manifest.activeTimelineKey === branchTimelineKey(resolveActiveBranchId(manifest.session)) &&
      manifest.timelines[0]?.key === manifest.activeTimelineKey
  )
const MessageChunkSchema = z.object({
  version: z.literal(MessageChunkSchemaVersion),
  sessionId: z.string(),
  timelineKey: z.string(),
  chunkId: z.string(),
  start: z.number().int().nonnegative(),
  end: z.number().int().positive(),
  messages: z.array(MessageEnvelopeSchema),
})

/** 保存边界校验整份窗口；坏分页或坏消息不能被裁剪成可覆盖磁盘的快照。 */
export function parseSessionSaveInput(sessionId: string, input: unknown): ParsedSessionSaveInput {
  const result = SessionSaveSnapshotSchema.safeParse(input)
  if (!result.success) throw historySnapshotError(result.error)
  const snapshot = result.data
  return {
    session: { ...snapshot.session, id: sessionId },
    timelines: snapshot.timelines.map((timeline) => ({
      ...timeline,
      messagePaging: toNullable(timeline.messagePaging),
    })),
    workerThreads: normalizeWorkerThreads(snapshot.workerThreads),
  }
}

/** 按 MessageChunkSize 切分 timeline，为每段计算 chunk id 与内容 hash。 */
function createChunkRefs(
  sessionId: string,
  timelineKey: string,
  messages: ChatPersistedMessageEnvelope[]
): MessageChunkRef[] {
  const refs: MessageChunkRef[] = []
  for (let start = 0; start < messages.length; start += MessageChunkSize) {
    const chunkMessages = messages.slice(start, start + MessageChunkSize)
    const end = start + chunkMessages.length
    refs.push({
      id: createChunkId(start),
      start,
      end,
      count: chunkMessages.length,
      hash: hashJson({ sessionId, timelineKey, start, messages: chunkMessages }),
    })
  }
  return refs
}

/** 从会话元数据和完整时间线生成落盘 manifest；时间由调用者提供。 */
export function buildSessionManifest(
  session: Record<string, unknown>,
  timelines: Map<string, ChatPersistedMessageEnvelope[]>,
  savedAt: number
): SessionManifest {
  const metadata = stripMessagesFromSession(session)
  const sessionId = readStringScalar(session.id) ?? ''
  return {
    version: SessionStateSchemaVersion,
    savedAt,
    sessionId,
    activeTimelineKey: branchTimelineKey(resolveActiveBranchId(session)),
    chunkSize: MessageChunkSize,
    timelines: Array.from(timelines.entries()).map(([key, messages]) => ({
      key,
      messageCount: messages.length,
      chunks: createChunkRefs(sessionId, key, messages),
    })),
    session: metadata,
  }
}

/** 当前索引必须覆盖完整连续时间线；坏引用不能被跳过后用于保存。 */
export function parseSessionManifest(raw: string): SessionManifest {
  return SessionManifestSchema.parse(JSON.parse(raw))
}

/** 消息分片必须与索引中的身份、区间及内容哈希完全一致。 */
export function parseMessageChunk(
  raw: string,
  sessionId: string,
  timelineKey: string,
  ref: MessageChunkRef
): StoredMessageChunk {
  const chunk = MessageChunkSchema.parse(JSON.parse(raw))
  const hash = hashJson({ sessionId, timelineKey, start: ref.start, messages: chunk.messages })
  if (
    chunk.sessionId !== sessionId ||
    chunk.timelineKey !== timelineKey ||
    chunk.chunkId !== ref.id ||
    chunk.start !== ref.start ||
    chunk.end !== ref.end ||
    chunk.messages.length !== ref.count ||
    hash !== ref.hash
  )
    throw new AppError('STORAGE_READ_FAILED', 'Message chunk does not match its manifest reference')
  return chunk
}

/** partial save：把 loaded 窗口按 loadedStart 索引 merge 进已有 timeline 数组。 */
export function mergeLoadedMessages(
  existing: ChatPersistedMessageEnvelope[],
  loaded: ChatPersistedMessageEnvelope[],
  loadedStart: number
): ChatPersistedMessageEnvelope[] {
  const next = [...existing]
  loaded.forEach((message, index) => {
    next[loadedStart + index] = message
  })
  return next
}

/**
 * 防误删：磁盘已有消息但本次 save 所有 timeline 均为空时拒绝写入。
 * 常见于 renderer 尚未 hydrate 就触发 save 的竞态。
 */
export function shouldIgnoreDestructiveEmptySave(
  inputs: TimelineSaveInput[],
  existing: Nullable<SessionManifest>
): boolean {
  const existingMessageCount =
    existing?.timelines.reduce((total, timeline) => total + timeline.messageCount, 0) ?? 0
  if (existingMessageCount <= 0) return false

  return !inputs.some((input) => !isEmpty(input.messages))
}

/**
 * 写入 manifest 前 strip 内联 messages/messagePaging，这些字段只存在于 chunk 文件与 rehydrate 后的
 * renderer 视图；旧版本落过的执行图、子线程与分支模型（分支表、头快照）也一并去掉。
 */
function stripMessagesFromSession(session: Record<string, unknown>): Record<string, unknown> {
  const {
    messages: _messages,
    messagePaging: _messagePaging,
    executionGraph: _executionGraph,
    workerThreads: _workerThreads,
    branches: _branches,
    headSnapshot: _headSnapshot,
    ...metadata
  } = session
  return {
    ...metadata,
    messages: [],
    messagePaging: null,
  }
}

/** 过滤掉无 threadId 的子 Agent 线程，并保留原始详情形状。 */
export function normalizeWorkerThreads(value: unknown): Array<Record<string, unknown>> {
  if (!isArray(value)) return []

  return value.flatMap((item) => {
    const record = asRecord(item)
    const threadId = readStringScalar(record?.threadId)
    if (!record || !threadId) return []

    return [{ ...record, threadId }]
  })
}

/** 摘要文件只保存卡片需要的信息，完整 messages 留到详情文件按需读取。 */
export function createWorkerThreadSummaries(
  workerThreads: Array<Record<string, unknown>>
): Array<Record<string, unknown>> {
  return workerThreads.map((thread) => {
    const { messages: _messages, ...summary } = thread
    return {
      ...summary,
      messages: [],
    }
  })
}

/** 摘要水合后的空 messages 表示详情尚未加载，保存元数据时不能抹掉磁盘上的执行过程。 */
export function preserveWorkerThreadMessages(
  incoming: Array<Record<string, unknown>>,
  existing: Array<Record<string, unknown>>
): Array<Record<string, unknown>> {
  const byId = new Map(existing.map((thread) => [thread.threadId, thread]))
  return incoming.map((thread) => {
    if (isArray(thread.messages) && !isEmpty(thread.messages)) return thread
    const previous = byId.get(thread.threadId)
    return previous ? { ...thread, messages: previous.messages } : thread
  })
}

/** 用独立详情补齐线程摘要，保留尚未落盘的摘要。 */
export function mergeWorkerThreadSummariesWithDetails(
  summaries: Array<Record<string, unknown>>,
  details: Array<Record<string, unknown>>
): Array<Record<string, unknown>> {
  const detailsById = new Map(
    details.flatMap((detail) => {
      const threadId = readStringScalar(detail.threadId)
      return threadId ? [[threadId, detail] as const] : []
    })
  )
  if (isEmpty(summaries)) return details

  const ordered = summaries.map((summary) => {
    const threadId = readStringScalar(summary.threadId)
    return (threadId ? detailsById.get(threadId) : null) ?? summary
  })
  const summaryIds = new Set(
    summaries.flatMap((summary) => {
      const threadId = readStringScalar(summary.threadId)
      return threadId ? [threadId] : []
    })
  )
  const extras = details.filter((detail) => {
    const threadId = readStringScalar(detail.threadId)
    return !!threadId && !summaryIds.has(threadId)
  })

  return [...ordered, ...extras]
}

/** 根据分片起点和标识查找当前索引项。 */
export function findExistingChunkRef(
  manifest: Nullable<SessionManifest>,
  timelineKey: string,
  ref: MessageChunkRef
): Nullable<MessageChunkRef> {
  const timeline = manifest?.timelines.find((entry) => entry.key === timelineKey)
  return toNullable(
    timeline?.chunks.find(
      (chunk) =>
        chunk.id === ref.id &&
        chunk.start === ref.start &&
        chunk.end === ref.end &&
        chunk.count === ref.count
    )
  )
}

/** save 短路：manifest 内容 fingerprint 未变则跳过写盘。 */
export function manifestContentFingerprint(manifest: Nullable<SessionManifest>): string {
  if (!manifest) return ''
  return hashJson({
    sessionId: manifest.sessionId,
    activeTimelineKey: manifest.activeTimelineKey,
    timelines: manifest.timelines,
    session: manifest.session,
  })
}

/** 从 session.activeBranchId 推断线性主线 id，缺席回落 {@link DEFAULT_ACTIVE_BRANCH_ID}（timeline key 单源，P3-11）。 */
function resolveActiveBranchId(session: Record<string, unknown>): string {
  const activeBranchId = readStringScalar(session.activeBranchId)
  if (activeBranchId) return activeBranchId
  return DEFAULT_ACTIVE_BRANCH_ID
}

/**
 * 解析线性主线或指定历史主线 id 的 timeline ref。
 * 每个 session 只有一条线性主线，按 branch:{branchId} 寻址。
 */
export function resolveTimelineRef(
  manifest: SessionManifest,
  branchId?: LooseOptional<string>
): Nullable<MessageTimelineRef> {
  const normalizedBranchId = branchId?.trim()
  if (normalizedBranchId)
    return resolveTimelineRefByKey(manifest, branchTimelineKey(normalizedBranchId))
  return resolveTimelineRefByKey(manifest, manifest.activeTimelineKey)
}

/** 按 timeline key 查找 manifest.timelines 条目。 */
function resolveTimelineRefByKey(
  manifest: SessionManifest,
  key: string
): Nullable<MessageTimelineRef> {
  return toNullable(manifest.timelines.find((timeline) => timeline.key === key))
}

/** 无效窗口没有覆盖历史或确认恢复游标的权限。 */
export function historySnapshotError(cause?: unknown): Error {
  return userFacingError(
    'VALIDATION',
    '会话快照不完整或格式无效，已拒绝保存。',
    { key: 'errors.storage.snapshotInvalid' },
    { cause }
  )
}

/** 现有索引或分片不可用时保留盘面，停止本次保存并交付可展示的错误。 */
export function historyWriteError(path: string, cause?: unknown): Error {
  return userFacingError(
    'STORAGE_READ_FAILED',
    '会话历史不可读，已拒绝覆盖历史。',
    {
      key: 'errors.storage.historyUnavailable',
    },
    { cause, context: { path } }
  )
}
