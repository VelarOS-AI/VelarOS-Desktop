import { userFacingError } from '@shared/errors/UserFacingError'
import {
  isArray,
  isBlank,
  isEmpty,
  isNumber,
  isObject,
  isPresent,
  isString,
  numberOrNull,
  toNullable,
} from '@velaros-ai/core'

import { asRecord, readStringScalar } from '@velaros-ai/core/utils/unknownJsonRecord'
import {
  branchTimelineKey,
  DEFAULT_ACTIVE_BRANCH_ID,
  type ChatPersistedMessageEnvelope,
  type ChatSessionStateSaveSnapshot,
  type ChatSessionStateTimelineSnapshot,
  isChatPersistedMessageEnvelope,
} from '@velaros/ipc'

import type {
  MessageChunkRef,
  MessageTimelineRef,
  SessionManifest,
  TimelineSaveInput,
  ParsedSessionSaveInput,
} from '../types/HistoryTypes'
import {
  hashJson,
  createChunkId,
  SessionStateSchemaVersion,
  MessageChunkSize,
} from '../../utils/history'

/** 解析当前保存输入并归一化消息窗口；格式不符时返回 null。 */
export function parseSessionSaveInput(
  sessionId: string,
  input: ChatSessionStateSaveSnapshot
): Nullable<ParsedSessionSaveInput> {
  if (!input || input.version !== SessionStateSchemaVersion || !isObject(input.session)) return null
  const session = withSessionId(input.session as Record<string, any>, sessionId)

  const timelines = isArray(input.timelines)
    ? input.timelines.flatMap((timeline) => normalizeTimelineSaveInput(timeline))
    : []

  return {
    session,
    timelines: filterLinearTimelineInputs(session, timelines),
    workerThreads: normalizeWorkerThreads(input.workerThreads),
  }
}

/** 只保留当前产品主线对应的消息时间线。 */
export function filterLinearTimelineInputs(
  session: Record<string, any>,
  timelines: TimelineSaveInput[]
): TimelineSaveInput[] {
  // 每个 session 只有一条线性主线 timeline（branch:{activeBranchId}）。
  const allowedTimelineKeys = new Set<string>([branchTimelineKey(resolveActiveBranchId(session))])
  return timelines.filter((timeline) => allowedTimelineKeys.has(timeline.key))
}

/** 强制 session.id 与 IPC 传入的 sessionId 对齐。 */
export function withSessionId(
  session: Record<string, any>,
  sessionId: string
): Record<string, any> {
  return {
    ...session,
    id: sessionId,
  }
}

/** 将 renderer 单条 timeline snapshot 转为内部 TimelineSaveInput（含 partial 标记）。 */
export function normalizeTimelineSaveInput(
  value: ChatSessionStateTimelineSnapshot
): TimelineSaveInput[] {
  if (!value || !isString(value.key) || isBlank(value.key)) return []
  const paging = normalizeMessagePaging(value.messagePaging)
  return [
    {
      key: value.key,
      messages: normalizeMessages(value.messages),
      loadedStart: paging?.loadedFromIndex ?? 0,
      totalCount: toNullable(paging?.totalCount),
      partial: !!paging,
      truncateToTotalCount: normalizeTruncateTotalCount(value.truncateToTotalCount),
    },
  ]
}

/** 按 MessageChunkSize 切分 timeline，为每段计算 chunk id 与内容 hash。 */
export function createChunkRefs(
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
  session: Record<string, any>,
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

/** 校验当前 manifest 格式并归一化时间线；JSON 语法错误由读取方记录。 */
export function parseSessionManifest(raw: string): Nullable<SessionManifest> {
  const parsed = JSON.parse(raw) as Partial<SessionManifest>
  if (
    parsed.version !== SessionStateSchemaVersion ||
    !isString(parsed.sessionId) ||
    !isString(parsed.activeTimelineKey) ||
    !isArray(parsed.timelines) ||
    !parsed.session ||
    !isObject(parsed.session)
  )
    return null

  return {
    version: SessionStateSchemaVersion,
    savedAt: isNumber(parsed.savedAt) ? parsed.savedAt : 0,
    sessionId: parsed.sessionId,
    activeTimelineKey: parsed.activeTimelineKey,
    chunkSize: MessageChunkSize,
    timelines: parsed.timelines.flatMap((timeline) => normalizeTimelineRef(timeline)),
    session: parsed.session as Record<string, any>,
  }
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
  return next.filter(isChatPersistedMessageEnvelope)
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

  // 声明了权威总长 = 用户明确要求截断（回退到第一条消息就会得到一个空窗口）。这不是竞态，
  // 不能按「renderer 还没 hydrate」丢弃，否则回退到开头永远存不下去、重启原样复活。
  if (inputs.some((input) => isPresent(input.truncateToTotalCount))) return false

  return !inputs.some((input) => !isEmpty(input.messages))
}

/**
 * 写入 manifest 前 strip 内联 messages/messagePaging/executionGraph，
 * 这些字段只存在于 chunk 文件与 rehydrate 后的 renderer 视图。
 */
export function stripMessagesFromSession(session: Record<string, any>): Record<string, any> {
  const {
    messages: _messages,
    messagePaging: _messagePaging,
    executionGraph: _executionGraph,
    workerThreads: _workerThreads,
    ...metadata
  } = session
  return {
    ...metadata,
    branches: [],
    headSnapshot: null,
    messages: [],
    messagePaging: null,
    executionGraph: null,
  }
}

/** 归一化回退声明的权威总长；非法（缺席 / 非数字 / 负数）一律视为未声明。 */
export function normalizeTruncateTotalCount(value: unknown): Nullable<number> {
  const total = numberOrNull(value)
  return isPresent(total) && total >= 0 ? Math.floor(total) : null
}

/** 校验并归一化 virtual scroll 的 messagePaging；非法则视为全量 timeline。 */
export function normalizeMessagePaging(
  value: unknown
): Nullable<{ loadedFromIndex: number; totalCount: number }> {
  const paging = asRecord(value)
  const loadedFromIndex = numberOrNull(paging?.loadedFromIndex)
  const totalCount = numberOrNull(paging?.totalCount)
  if (!isPresent(loadedFromIndex) || !isPresent(totalCount)) return null
  const normalizedLoadedFromIndex = Math.max(0, Math.floor(loadedFromIndex))
  const normalizedTotalCount = Math.max(0, Math.floor(totalCount))
  return normalizedLoadedFromIndex > 0 && normalizedTotalCount >= normalizedLoadedFromIndex
    ? {
        loadedFromIndex: normalizedLoadedFromIndex,
        totalCount: normalizedTotalCount,
      }
    : null
}

/** 校验消息稳定外框；块及产品扩展字段保持不透明且不做裁剪。 */
export function normalizeMessages(value: unknown): ChatPersistedMessageEnvelope[] {
  return isArray(value) ? value.filter(isChatPersistedMessageEnvelope) : []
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

/** 单条 timeline ref 字段校验。 */
export function normalizeTimelineRef(value: unknown): MessageTimelineRef[] {
  const record = asRecord(value)
  if (!record || !isString(record.key) || !isNumber(record.messageCount) || !isArray(record.chunks))
    return []
  return [
    {
      key: record.key,
      messageCount: Math.max(0, Math.floor(record.messageCount)),
      chunks: record.chunks.flatMap((chunk) => normalizeChunkRef(chunk)),
    },
  ]
}

/** 单条 chunk ref 字段校验。 */
export function normalizeChunkRef(value: unknown): MessageChunkRef[] {
  const record = asRecord(value)
  if (
    !record ||
    !isString(record.id) ||
    !isNumber(record.start) ||
    !isNumber(record.end) ||
    !isNumber(record.count) ||
    !isString(record.hash)
  )
    return []
  return [
    {
      id: record.id,
      start: record.start,
      end: record.end,
      count: record.count,
      hash: record.hash,
    },
  ]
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
export function resolveActiveBranchId(session: Record<string, any>): string {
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
  return toNullable(
    resolveTimelineRefByKey(manifest, manifest.activeTimelineKey) ?? manifest.timelines[0]
  )
}

/** 按 timeline key 查找 manifest.timelines 条目。 */
export function resolveTimelineRefByKey(
  manifest: SessionManifest,
  key: string
): Nullable<MessageTimelineRef> {
  return toNullable(manifest.timelines.find((timeline) => timeline.key === key))
}

/** 现有索引不可用时保留盘面，停止本次保存并交付可展示的错误。 */
export function historyWriteError(path: string, cause?: unknown): Error {
  return userFacingError(
    'STORAGE_READ_FAILED',
    '会话索引不可读，已拒绝覆盖历史。',
    {
      key: 'errors.storage.historyUnavailable',
    },
    { cause, context: { path } }
  )
}
