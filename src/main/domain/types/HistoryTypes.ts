import type { ChatPersistedMessageEnvelope, ChatPersistedMessagePaging } from '@velaros/ipc'
import type { ChatSessionToolResultPayload, SerializedMessage } from '@velaros/ipc/protocol'

import type {
  MessageChunkSchemaVersion,
  MessageChunkSize,
  SessionStateSchemaVersion,
} from '../../utils/history'
import type { PayloadBlobVersion } from '../rules/HistoryPayloads'
/**
 * manifest 中对一个 chunk 文件的索引条目。
 * hash 为 chunk 内容 SHA256，用于 skip 未变化 chunk 的重复写入。
 */
export interface MessageChunkRef {
  /** 文件名 stem，如 `00000000`（start 的 8 位 padding）。 */
  id: string
  /** 该 chunk 在 timeline 中的起始 message 下标（含）。 */
  start: number
  /** 结束下标（不含）。 */
  end: number
  /** 本 chunk 实际消息条数。 */
  count: number
  hash: string
}

/**
 * 一条消息时间线在 manifest 中的引用。
 * 线性主线使用 `branch:{id}` key。
 */
export interface MessageTimelineRef {
  key: string
  messageCount: number
  chunks: MessageChunkRef[]
}

/**
 * 磁盘 manifest 根结构（manifest.json）。
 * session 字段不含 messages 数组——消息只在 chunks 里。
 * 扁平「一 session = 一工作区」，不再有内嵌 workspaceContexts。
 */
export interface SessionManifest {
  version: typeof SessionStateSchemaVersion
  savedAt: number
  sessionId: string
  /** 当前线性主线对应的 timeline key。 */
  activeTimelineKey: string
  chunkSize: typeof MessageChunkSize
  timelines: MessageTimelineRef[]
  /** StoredChatSession 元数据（title、runtime 等），messages 已 strip。 */
  session: Record<string, unknown>
}

/** 单个 chunk 文件 on-disk 格式。 */
export interface StoredMessageChunk {
  version: typeof MessageChunkSchemaVersion
  sessionId: string
  timelineKey: string
  chunkId: string
  start: number
  end: number
  messages: ChatPersistedMessageEnvelope[]
}

/** 子线程稳定外框；产品扩展字段和执行消息保持不透明。 */
export interface StoredWorkerThread extends Record<string, unknown> {
  threadId: string
  messages: unknown[]
}

export interface StoredWorkerThreadsFile {
  version: 1
  sessionId: string
  workerThreads: StoredWorkerThread[]
}

export interface StoredWorkerThreadDetailFile {
  version: 1
  sessionId: string
  threadId: string
  workerThread: StoredWorkerThread
}

/** save 路径上的中间计划：manifest + 各 timeline 完整 messages。 */
export interface SessionSavePlan {
  manifest: SessionManifest
  timelines: Map<string, ChatPersistedMessageEnvelope[]>
  workerThreads: StoredWorkerThread[]
  workerThreadSummaries: StoredWorkerThread[]
}

/** renderer 传入的单条 timeline 窗口（支持 partial + messagePaging 合并）。 */
export interface TimelineSaveInput {
  key: string
  messages: ChatPersistedMessageEnvelope[]
  /** 有分页信息时只修补已加载窗口，缺席时才是完整时间线。 */
  messagePaging: Nullable<ChatPersistedMessagePaging>
}

/** load 时 rehydrate 给 renderer 的 messages + 可选 paging。 */
export interface TimelineWindow {
  messages: ChatPersistedMessageEnvelope[]
  messagePaging: Nullable<{ loadedFromIndex: number; totalCount: number }>
}

/** parseSessionSaveInput 输出：session 元数据 + 显式 timelines。 */
export interface ParsedSessionSaveInput {
  session: Record<string, unknown>
  timelines: TimelineSaveInput[]
  workerThreads: StoredWorkerThread[]
}

/** user/assistant serialized message 磁盘格式。 */
export interface StoredMessagePayloadBlob {
  version: typeof PayloadBlobVersion
  /** 与 snapshot 中 Record 键一致（通常为 messageId）。 */
  key: string
  message: SerializedMessage
}

/** 工具结果 blob 磁盘格式。 */
export interface StoredToolPayloadBlob {
  version: typeof PayloadBlobVersion
  key: string
  payload: ChatSessionToolResultPayload
}

/** 历史存储交付给搜索的原始会话；消息包含完整活跃时间线。 */
export interface HistorySearchSource {
  sessionId: string
  session: Record<string, unknown>
  messages: ChatPersistedMessageEnvelope[]
}

/** 搜索只缓存所需文本与定位信息。 */
export interface SearchMessage {
  messageId: string
  messageIndex: number
  role: string
  timestamp: number
  text: string
  searchableText: string
}

/** 产品元数据与完整消息索引。 */
export interface SearchSession {
  sessionId: string
  folderId: string
  title: string
  createdAt: number
  updatedAt: number
  messages: SearchMessage[]
}

/** 当前产品查询的词项、路径和符号线索。 */
export interface HistorySearchQuery {
  text: string
  normalized: string
  terms: string[]
  paths: string[]
  symbols: string[]
}

/** 当前存储代次的搜索缓存。 */
export interface HistorySearchCache {
  revision: string
  loadedAt: number
  sessions: SearchSession[]
}
