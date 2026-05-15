import type { SerializedError } from '../error'

import type {
  AgentDeveloperContext,
  ChatPromptFeatureId,
  CodingOrchestratorMode,
  StreamAssistantRawPayload,
  StreamTurnContextPayload,
  StreamWorkerThreadPayload,
} from './agent'
import type { StreamStatePayload } from './chatRuntime'
import type {
  ExecutionEventRecord,
  ExecutionPlanView,
  ExecutionStatus,
  ExecutionTaskExecutionAdvice,
  ExecutionTaskRecord,
} from './execution'
import type { MemorySaveCardBlock } from './storage'
import type { AgentRoleId, AppLocale, ChatProviderId } from './system'
import type { SystemToolInstallSuggestionBlock } from './systemTool'
import type { TeamStrategy } from './team'
import type { CapabilityAutoApprovalNoticeBlock } from './tool'
import type { WorkspaceAutoApprovalNoticeBlock, WorkspaceSwitchSuggestionBlock } from './workspace'

export * from './agent'
export * from './chatRuntime'
export * from './execution'
export * from './knowledge'
export * from './runtimeTarget'
export * from './selfIteration'
export * from './skill'
export * from './storage'
export * from './system'
export * from './systemTool'
export * from './team'
export * from './tool'
export * from './workbench'
export * from './workspace'

// ─── 消息内容块 ───────────────────────────────────────────────────────────────

export interface TextBlock {
  type: 'text'
  text: string
  tone?: 'default' | 'error'
}

export interface ThinkingBlock {
  type: 'thinking'
  text: string
  streamId?: string
}

export interface ToolCallBlock {
  type: 'tool-call'
  toolCallId: string
  toolName: string
  args: Record<string, unknown>
  /** 工具所属类别，由后端注入，前端直接用于渲染，不再需要工具名映射表 */
  categoryId?: import('./tool').ToolCategoryId | null
  /** 填入后表示该工具已执行完毕 */
  result?: unknown
  /** 发送给模型前裁剪过的工具结果 */
  serializedResult?: string
  /** 工具结果已移到 session workspace 文件中 */
  resultStoredInWorkspace?: boolean
  /** 工具执行出错时的错误信息 */
  error?: string
  /** 是否正在执行 */
  isRunning?: boolean
  /** 工具开始执行的客户端时间戳 */
  startedAt?: number
  /** 工具结束执行的客户端时间戳 */
  finishedAt?: number
  /** 工具副作用语义，由后端计算后附加，前端无需解析结果 */
  effects?: import('./index').StreamToolResultEffects
}

export type ContentBlock =
  | TextBlock
  | ThinkingBlock
  | ToolCallBlock
  | SystemToolInstallSuggestionBlock
  | CapabilityAutoApprovalNoticeBlock
  | WorkspaceSwitchSuggestionBlock
  | WorkspaceAutoApprovalNoticeBlock
  | MemorySaveCardBlock

export interface ChatAttachmentMeta {
  id: string
  kind: 'image' | 'file'
  name: string
  mediaType: string
  size: number
  path?: string
  lastModified?: number
}

export interface SerializedImageAttachment {
  id: string
  kind: 'image'
  filename: string
  mediaType: string
  data: string
  size: number
}

// ─── 渲染层消息（含 UI 状态，不跨 IPC） ───────────────────────────────────────

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  /** 结构化内容块列表；纯文本时 blocks 只有一个 TextBlock */
  blocks: ContentBlock[]
  attachments?: ChatAttachmentMeta[]
  serialized?: SerializedMessage
  /** 用户原始 serialized payload 已移到 session workspace 文件中 */
  serializedStoredInWorkspace?: boolean
  /** 用户在运行中补充给下一轮的引导消息状态。 */
  guidanceStatus?: 'pending' | 'sent'
  /** 毫秒时间戳，由客户端本地生成 */
  timestamp: number
}

// ─── IPC 传输格式（纯数据，主进程用来构造 CoreMessage） ───────────────────────

/**
 * 跨 IPC 传输的历史消息格式
 * 将 ChatMessage 的 blocks 扁平化，方便主进程直接转为 ai SDK CoreMessage
 */
export interface SerializedMessage {
  role: 'user' | 'assistant'
  /** 纯文本块 */
  textBlocks: string[]
  /** 用户消息中附带的图片输入，会按 image part 发送给模型 */
  imageAttachments?: SerializedImageAttachment[]
  /** 已完成的 tool call，用于重建多轮上下文 */
  toolCalls: Array<{
    toolCallId: string
    toolName: string
    /** 发送给模型前裁剪过的工具参数，避免生成文件等大输入被跨轮回放 */
    args: Record<string, unknown>
    /** 发送给模型前裁剪过的工具结果，避免跨次请求时上下文膨胀 */
    serializedResult?: string
  }>
}

export interface ChatSendRequest {
  sessionId: string
  messages: SerializedMessage[]
  locale?: AppLocale
  teamStrategy?: TeamStrategy
  model?: string
  promptFeatures?: ChatPromptFeatureId[]
  orchestratorMode?: CodingOrchestratorMode
  selectedSkillIds?: string[]
  developerContext?: AgentDeveloperContext | null
}

export interface ChatAbortRequest {
  sessionId: string
}

export type ActiveContextArtifactKind = 'plan' | 'decision' | 'requirement'
export type ActiveContextArtifactScope = 'session' | 'workspace'
export type ActiveContextArtifactStatus = 'active' | 'completed' | 'archived'

export interface ActiveContextArtifact {
  id: string
  kind: ActiveContextArtifactKind
  scope: ActiveContextArtifactScope
  status: ActiveContextArtifactStatus
  sessionId: string
  workspaceRoot?: string | null
  title: string
  content: string
  sourceMessageId?: string | null
  metadata?: Record<string, unknown>
  createdAt: number
  updatedAt: number
}

export interface ActiveContextUpsertInput {
  id?: string
  kind: ActiveContextArtifactKind
  scope?: ActiveContextArtifactScope
  status?: ActiveContextArtifactStatus
  workspaceRoot?: string | null
  title: string
  content: string
  sourceMessageId?: string | null
  metadata?: Record<string, unknown>
}

export interface ActiveContextListOptions {
  status?: ActiveContextArtifactStatus | 'all'
  kinds?: ActiveContextArtifactKind[]
  workspaceRoot?: string | null
}

export interface ActiveContextArchiveFilter {
  ids?: string[]
  kinds?: ActiveContextArtifactKind[]
  workspaceRoot?: string | null
}

export interface ChatActiveContextRequest {
  sessionId: string
}

export interface ChatArchiveActiveContextRequest {
  sessionId: string
  filter: ActiveContextArchiveFilter
}

export interface ChatSessionWorkspaceToolResultPayload {
  serializedResult: string
  displayResult: unknown
}

export interface ChatSessionWorkspacePayloadSnapshot {
  sessionId: string
  userMessages: Record<string, SerializedMessage>
  /** assistant 消息的 serialized payload，卸载到文件以减少 localStorage 体积 */
  assistantMessages: Record<string, SerializedMessage>
  toolResults: Record<string, ChatSessionWorkspaceToolResultPayload>
}

export interface ChatPersistSessionWorkspacePayloadsRequest {
  sessions: ChatSessionWorkspacePayloadSnapshot[]
}

export interface ChatLoadSessionWorkspacePayloadRequest {
  sessionId: string
}

// ─── Session State Disk Storage ───────────────────────────────────────────────

/**
 * 单个 session 完整状态的保存请求。
 * data 是 JSON 序列化的 StoredChatSession，以字符串形式传输避免再序列化开销。
 */
export interface ChatSaveSessionStateRequest {
  sessionId: string
  /** JSON-serialized StoredChatSession */
  data: string
}

/** 单个 session 磁盘文件记录。 */
export interface ChatSessionStateDiskEntry {
  sessionId: string
  /** JSON-serialized StoredChatSession */
  data: string
}

/** 启动时批量返回所有已保存的 session 状态。 */
export interface ChatLoadAllSessionStatesResponse {
  sessions: ChatSessionStateDiskEntry[]
}

/**
 * 按需加载较老消息的请求。
 *
 * beforeIndex: 当前已加载部分在全量数组中的起始下标（即 messages[beforeIndex..]已在内存中）。
 * count: 本次期望加载多少条消息。
 */
export interface ChatLoadOlderMessagesRequest {
  sessionId: string
  /** 已在内存中的消息在全量数组里的起始位置 */
  beforeIndex: number
  /** 期望加载的条数 */
  count: number
}

/** 加载较老消息的响应。 */
export interface ChatLoadOlderMessagesResponse {
  /** 载入的消息（按时间顺序） */
  messages: ChatMessage[]
  /** 这批消息在全量数组里的起始位置 */
  loadedFromIndex: number
  /** 是否还有更老的消息 */
  hasMore: boolean
}

export interface ChatStreamSnapshotCursor {
  sessionId: string
  afterSequence?: number | null
}

export interface ChatStreamSnapshotRequest {
  cursors?: ChatStreamSnapshotCursor[]
}

// ─── IPC 事件载荷 ──────────────────────────────────────────────────────────────

export interface StreamToolCallPayload {
  toolCallId: string
  toolName: string
  args: Record<string, unknown>
  /** 工具所属类别，由后端 ToolRegistry 解析注入，前端直接用于渲染 */
  categoryId?: import('./tool').ToolCategoryId | null
}

export interface StreamReasoningPayload {
  id: string
  text: string
}

export interface StreamToolResultEffects {
  /** 是否应触发工作区版本刷新（写文件/移动/删除等） */
  workspaceRefresh?: boolean
  /** 是否产生了实际文件变更（非 dryRun 且非 unchanged） */
  fileChanged?: boolean
  /** 是否应触发浏览器上下文刷新 */
  browserContextChanged?: boolean
  /** 是否应触发工作区根目录变更 */
  workspaceMutated?: boolean
  /**
   * 实际写入文件的工作区根目录绝对路径。
   * 当工具通过显式 cwd 写入非 activeRoot 工作区时，此字段携带真实写入路径，
   * 供 git 摘要刷新等逻辑按实际路径归属，而不是只看 activeRoot。
   */
  changedRoot?: string
}

export interface StreamToolResultPayload {
  toolCallId: string
  result: unknown
  error?: string
  /** 工具执行产生的副作用语义，由后端计算后附加，前端无需解析结果 */
  effects?: StreamToolResultEffects
}

export interface StreamExecutionGraphPayload {
  kind: 'execution-graph'
  executionId: string
  sourceSessionId: string
  status: ExecutionStatus
  currentTaskId: string | null
  currentRecommendedAction: ExecutionTaskRecord['recommendedAction']
  currentExecutionAdvice: ExecutionTaskExecutionAdvice | null
  planView: ExecutionPlanView | null
  roleId: AgentRoleId | null
  roleLabel: string | null
  tasks: ExecutionTaskRecord[]
  events: ExecutionEventRecord[]
}

export type StreamDebugPayload =
  | StreamTurnContextPayload
  | StreamAssistantRawPayload
  | StreamExecutionGraphPayload

export type ChatStreamNoticeEvent = {
  type: 'notice'
  kind:
    | 'capability-auto-approval'
    | 'workspace-auto-approval'
    | 'workspace-switch'
    | 'system-tool-install'
  payload: unknown
}

export type ChatStreamEvent =
  | { type: 'reasoning'; payload: StreamReasoningPayload }
  | { type: 'tool-call'; payload: StreamToolCallPayload }
  | { type: 'tool-result'; payload: StreamToolResultPayload }
  | { type: 'worker-thread'; payload: StreamWorkerThreadPayload }
  | { type: 'state'; payload: StreamStatePayload }
  | { type: 'debug'; payload: StreamDebugPayload }
  | ChatStreamNoticeEvent
  | { type: 'end' }
  | { type: 'error'; payload: SerializedError }

/** IPC 信封：所有 stream 事件都携带 sourceSessionId，前端据此路由到正确 session */
export interface ChatStreamDeltaEnvelope {
  sourceSessionId: string
  text: string
  sequence?: number
}

export interface ChatStreamEventEnvelope {
  sourceSessionId: string
  event: ChatStreamEvent
  sequence?: number
}

export type ChatStreamSnapshotItem =
  | { kind: 'delta'; sequence: number; text: string }
  | { kind: 'event'; sequence: number; event: ChatStreamEvent }

export interface ChatStreamSnapshot {
  sourceSessionId: string
  isStreaming: boolean
  latestSequence: number
  items: ChatStreamSnapshotItem[]
}

export interface ListProviderModelsRequest {
  provider: ChatProviderId
}

export interface ValidateProviderRuntimeRequest {
  provider: ChatProviderId
  apiKey: string
  baseURL: string
  defaultModel?: string
}

// ─── 配置 ─────────────────────────────────────────────────────────────────────

export interface ChatConfig {
  provider: ChatProviderId
  apiKey: string
  baseURL: string
  model: string
  systemPromptAppend: string
}
