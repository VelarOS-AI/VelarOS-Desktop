import type {
  ChatPersistedMessageEnvelope,
  ChatPersistedMessagePaging,
  ChatPersistedWorkerThread,
} from '@velaros/ipc'

/** 只有 Main 落盘时生成的内容引用；产品消息其余字段保持不透明。 */
export interface StoredMessageEnvelope extends ChatPersistedMessageEnvelope {
  payloadRef?: string
}

/** 不可变消息分片的真实区间与内容身份。 */
export interface MessageChunkRef {
  start: number
  end: number
  hash: string
  /** 原始分片的身份和区间，引用只公开本清单的 end。 */
  inherited?: { sessionId: string; key: string; end: number }
}

export interface MessageTimelineRef {
  key: string
  messageCount: number
  chunks: MessageChunkRef[]
}

/** 摘要只在唯一 manifest 中持有；正文由不可变详情引用。 */
export interface WorkerThreadRef {
  threadId: string
  summary: Record<string, unknown>
  detailRef: string
  sourceSessionId?: string
}

/** 一次会话快照唯一的可变发布根。 */
export interface SessionManifest {
  version: 2
  savedAt: number
  sessionId: string
  session: Record<string, unknown>
  timeline: MessageTimelineRef
  workerThreads: WorkerThreadRef[]
  fork?: { sessionId: string; messageId: string }
}

export interface StoredMessageChunk {
  version: 2
  sessionId: string
  timelineKey: string
  start: number
  end: number
  messages: StoredMessageEnvelope[]
}

export interface StoredWorkerThreadDetailFile {
  version: 2
  sessionId: string
  threadId: string
  messages: StoredMessageEnvelope[]
}

/** 包裹 opaque 产品字符串，hash 覆盖实际 JSON 文件字节。 */
export interface StoredMessagePayloadBlob {
  version: 2
  payload: string
}

export interface SessionSavePlan {
  manifest: SessionManifest
  messages: StoredMessageEnvelope[]
  workerDetails: Map<string, StoredWorkerThreadDetailFile>
  payloads: Map<string, StoredMessagePayloadBlob>
  references: Set<string>
}

export interface TimelineSaveInput {
  key: string
  messages: ChatPersistedMessageEnvelope[]
  messagePaging: Nullable<ChatPersistedMessagePaging>
}

export interface TimelineWindow {
  messages: StoredMessageEnvelope[]
  messagePaging: Nullable<ChatPersistedMessagePaging>
}

export interface ParsedSessionSaveInput {
  session: Record<string, unknown>
  timeline: TimelineSaveInput
  workerThreads: ChatPersistedWorkerThread[]
  payloads: Map<string, string>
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
  folderId: Nullable<string>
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
