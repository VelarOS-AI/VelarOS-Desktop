import { isArray, isFiniteNumber, isRecord, isString } from '@velaros-ai/velaros/core'

/** Desktop 产品会话快照的当前格式。 */
export const ChatSessionStorageVersion = 2
/** 文件夹与独立会话组织注册表的当前格式。 */
export const ChatFolderRegistryVersion = 3
/** 活动时间线没有显式标识时使用的产品主线。 */
export const DEFAULT_ACTIVE_BRANCH_ID = 'main'
/** 产品磁盘时间线的统一键；主进程、renderer 和投影共用。 */
export function branchTimelineKey(branchId: string): string {
  return `branch:${branchId}`
}

/**
 * 产品中立的持久化消息信封。
 *
 * IPC 与主进程存储只拥有消息的稳定外框；`blocks` 内部内容及其余产品字段保持不透明，
 * 由 Desktop 等产品在各自组合边界解释。额外字段会随原对象原样序列化，不在此处投影或裁剪。
 */
export interface ChatPersistedMessageEnvelope {
  id: string
  role: string
  blocks: unknown[]
  timestamp: number
}

/** 校验消息外框；时间戳须可保留于 JSON，块内容保持不透明。 */
export function isChatPersistedMessageEnvelope(
  value: unknown
): value is ChatPersistedMessageEnvelope {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.role) &&
    isArray(value.blocks) &&
    isFiniteNumber(value.timestamp)
  )
}

export interface ChatPersistedMessagePaging {
  loadedFromIndex: number
  totalCount: number
}

interface ChatSessionStateTimelineSnapshot {
  key: string
  messages: ChatPersistedMessageEnvelope[]
  messagePaging: Nullable<ChatPersistedMessagePaging>
}

/** 子线程稳定身份与正文；其余产品元数据保持不透明。 */
export interface ChatPersistedWorkerThread extends Record<string, unknown> {
  threadId: string
  messages: ChatPersistedMessageEnvelope[]
}

/** 子线程的共享稳定外框；不解释产品私有字段。 */
function isChatPersistedWorkerThread(value: unknown): value is ChatPersistedWorkerThread {
  return (
    isRecord(value) &&
    isString(value.threadId) &&
    value.threadId.trim().length > 0 &&
    isArray(value.messages) &&
    value.messages.every(isChatPersistedMessageEnvelope)
  )
}

export interface ChatSessionStateSaveSnapshot {
  version: typeof ChatSessionStorageVersion
  /** 已移除时间线消息数组的产品会话元数据。 */
  session: Record<string, unknown>
  timeline: ChatSessionStateTimelineSnapshot
  /** 产品拥有的子执行线程；主进程只负责独立持久化。 */
  workerThreads: ChatPersistedWorkerThread[]
  /** message.id 对应产品 serialized 的完整 JSON 字符串，主进程只保管字节。 */
  payloads: Record<string, string>
}

/** 一次持久化交付必须完整；路径、引用和窗口合并由存储所有者继续核验。 */
export function isChatSessionStateSaveSnapshot(
  value: unknown
): value is ChatSessionStateSaveSnapshot {
  if (!isRecord(value) || value.version !== ChatSessionStorageVersion || !isRecord(value.session))
    return false
  const timeline = value.timeline
  if (
    !isRecord(timeline) ||
    !isString(timeline.key) ||
    !isArray(timeline.messages) ||
    !timeline.messages.every(isChatPersistedMessageEnvelope)
  )
    return false
  const paging = timeline.messagePaging
  if (
    paging !== null &&
    !(
      isRecord(paging) &&
      isFiniteNumber(paging.loadedFromIndex) &&
      Number.isInteger(paging.loadedFromIndex) &&
      isFiniteNumber(paging.totalCount) &&
      Number.isInteger(paging.totalCount) &&
      paging.loadedFromIndex >= 0 &&
      paging.loadedFromIndex <= paging.totalCount
    )
  )
    return false
  return (
    isArray(value.workerThreads) &&
    value.workerThreads.every(isChatPersistedWorkerThread) &&
    isRecord(value.payloads) &&
    Object.values(value.payloads).every(isString)
  )
}

export interface ChatSaveSessionStateRequest {
  sessionId: string
  snapshot: ChatSessionStateSaveSnapshot
}

export interface ChatSessionStateDiskEntry {
  sessionId: string
  /** 摘要仍可辨认，正文不可使用；只读展示，禁止回存为空会话。 */
  corrupted?: true
  /** 产品会话快照的 JSON 字符串。 */
  data: string
  payloads: Record<string, string>
}

export interface ChatStartupSessionStateResponse {
  activeEntry: Nullable<ChatSessionStateDiskEntry>
  sessionCount: number
}

export interface ChatForkSessionRequest {
  sessionId: string
  messageId: string
}

export interface ChatLoadOlderMessagesRequest {
  sessionId: string
  branchId?: LooseOptional<string>
  beforeIndex: number
  count: number
}

export interface ChatLoadOlderMessagesResponse {
  messages: ChatPersistedMessageEnvelope[]
  loadedFromIndex: number
  hasMore: boolean
  payloads: Record<string, string>
}

/** 产品历史搜索请求。 */
export interface ChatSessionSearchRequest {
  query: string
  limit?: LooseOptional<number>
}

/** 命中位置使用完整消息时间线下标。 */
interface ChatSessionSearchMatch {
  messageId: string
  messageIndex: number
  role: string
  timestamp: number
  score: number
  snippet: string
}

/** 按成员会话分组的搜索结果。 */
export interface ChatSessionSearchResultGroup {
  sessionId: string
  folderId: Nullable<string>
  title: string
  createdAt: number
  updatedAt: number
  topScore: number
  matches: ChatSessionSearchMatch[]
}

/** 当前查询及其结果分组。 */
export interface ChatSessionSearchResponse {
  query: string
  groups: ChatSessionSearchResultGroup[]
}
