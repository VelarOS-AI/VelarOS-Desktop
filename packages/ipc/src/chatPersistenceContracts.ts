import { isArray, isNumber, isRecord, isString } from '@velaros-ai/core'

/** Desktop 产品会话快照的当前格式。 */
export const ChatSessionStorageVersion = 1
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

/** 持久化边界的最小结构校验；不会检查或改写不透明的产品块。 */
export function isChatPersistedMessageEnvelope(
  value: unknown
): value is ChatPersistedMessageEnvelope {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.role) &&
    isArray(value.blocks) &&
    isNumber(value.timestamp)
  )
}

export interface ChatPersistedMessagePaging {
  loadedFromIndex: number
  totalCount: number
}

export interface ChatSessionStateTimelineSnapshot {
  key: string
  messages: ChatPersistedMessageEnvelope[]
  messagePaging?: LooseOptional<ChatPersistedMessagePaging>
  /**
   * 权威总长：磁盘上超出这个数量的消息一律丢弃。
   *
   * 分页保存平时**只增不减**（合并时对磁盘既有数量取 max），因为 renderer 手上只有尾窗，
   * 一份陈旧快照的小 totalCount 不能拿来删磁盘上的消息。而会话回退是用户明确要求「这之后的
   * 都不要了」——它必须能缩短时间线，所以把这个意图做成一个显式字段，而不是让保存路径去
   * 猜哪个 totalCount 可信。只有回退这一条路会填它。
   */
  truncateToTotalCount?: LooseOptional<number>
}

export interface ChatSessionStateSaveSnapshot {
  version: typeof ChatSessionStorageVersion
  /** 已移除时间线消息数组的产品会话元数据。 */
  session: Record<string, unknown>
  timelines: ChatSessionStateTimelineSnapshot[]
  /** 产品拥有的子执行线程；主进程只负责独立持久化。 */
  workerThreads?: unknown[]
}

export interface ChatSaveSessionStateRequest {
  sessionId: string
  snapshot?: LooseOptional<ChatSessionStateSaveSnapshot>
}

export interface ChatSessionStateDiskEntry {
  sessionId: string
  /** 产品会话快照的 JSON 字符串。 */
  data: string
}

export interface ChatStartupSessionStateResponse {
  activeEntry: Nullable<ChatSessionStateDiskEntry>
  sessionCount: number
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
}

/** 产品历史搜索请求。 */
export interface ChatSessionSearchRequest {
  query: string
  limit?: LooseOptional<number>
}

/** 命中位置使用完整消息时间线下标。 */
export interface ChatSessionSearchMatch {
  messageId: string
  messageIndex: number
  role: string
  timestamp: number
  score: number
  matchType: 'keyword'
  snippet: string
}

/** 按成员会话分组的搜索结果。 */
export interface ChatSessionSearchResultGroup {
  sessionId: string
  folderId: string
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
