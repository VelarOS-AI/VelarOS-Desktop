import type { SerializedError } from '@velaros-ai/velaros/core/error'

import type { StreamToolResultEffects, StreamToolResultModelImage } from './agent'
import type { StreamStatePayload } from './chatRuntime'
import type { SerializedMessage } from './message'
import type { AppLocale } from './system'
import type { ToolCategoryId } from './tool'

export * from './agent'
export * from './chatRuntime'
export { isContentBlock } from './contentBlocks'
export * from './execution'
export * from './message'
export * from './system'
export * from './team'
export * from './tool'

// ─── 消息内容块 ───────────────────────────────────────────────────────────────

export interface TextBlock {
  type: 'text'
  text: string
  tone?: 'default' | 'error'
  /** 运行消息里的正文段身份（`conversation:${runId}:${turnId}` 或固定提示的 id）；旧消息没有。 */
  segmentId?: string
  /** 所属模型回合；脚本卡按它找到本回合的说明文字。 */
  turnId?: string
  /** 尚未被协议接纳的预览；运行收尾与重启恢复时清掉。 */
  preview?: boolean
}

/** 一次脚本执行里落定的能力调用。 */
interface ScriptExecutionCall {
  /** 模块 id，如 `velaros:console`。 */
  module: string
  operation: string
  status: 'pending' | 'succeeded' | 'failed' | 'cancelled'
  effect: 'none' | 'committed' | 'partial' | 'unknown'
  /** 有界参数原文（JSON 文本）。 */
  input: string
  /** 有界返回值或错误原文（JSON 文本）。 */
  output: string
  inputTruncated: boolean
  outputTruncated: boolean
}

/** 一次 ScriptAct 脚本执行：模型一轮里的一个 execute 声明；标题与模块在展示时推出。 */
export interface ScriptExecutionBlock {
  /** 原始执行语言，用于命令回执和恢复展示。 */
  language?: 'node' | 'shell'
  /** 标准进程的持久输出详情。 */
  processOutput?: string
  processOutputTruncated?: boolean
  type: 'script-execution'
  /** 稳定身份，同一张卡的更新原位替换。 */
  id: string
  /** execute 执行一次，observe 登记持续观察，blobs 绑定原文。 */
  kind: 'execute' | 'observe' | 'blobs'
  turnId: string
  status: 'writing' | 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'
  /** 宿主记录的执行起点，折叠与重新挂载不改变它。 */
  startedAt?: number
  source: string
  sourceTruncated: boolean
  blobName?: string
  calls: ScriptExecutionCall[]
  /** 脚本本身失败（导入、检查或运行错误）的原因。 */
  error: Nullable<string>
  /** 这次执行用了多少毫秒；还没有结果时为 null。 */
  durationMs: Nullable<number>
}

/**
 * 交互卡的种类：choice 选项题、form 表单、input 一句话的提问、confirm 确认、danger 危险命令确认、
 * login 登录墙（用户登录完点继续）、capability 缺能力的申请。
 */
export type InteractionKind =
  'choice' | 'form' | 'input' | 'confirm' | 'danger' | 'login' | 'capability'

/** pending 等回答；answered 已回答或已批准；declined 跳过或拒绝；expired 运行结束前没答，不再有效。 */
type InteractionStatus = 'pending' | 'answered' | 'declined' | 'expired'

export interface InteractionOption {
  id: string
  label: string
  description?: string
  recommended?: boolean
}

export interface InteractionField {
  id: string
  label: string
  kind: 'text' | 'number' | 'boolean' | 'choice'
  options?: InteractionOption[]
  multiple?: boolean
  required?: boolean
  placeholder?: string
}

/** 表单里一项的值：文字、数、真假，或选项 id（多选时是 id 列表）。 */
export type InteractionValue = string | number | boolean | string[]

/**
 * 用户给的回答：选项题是选中的 id 与另写的话，表单是各项的值，提问与能力申请是一段话，确认是批准；
 * 拒绝确认、跳过提问都是 declined，可以带理由。
 */
export interface InteractionAnswer {
  choices?: string[]
  text?: string
  values?: Record<string, InteractionValue>
  approved?: boolean
  declined?: boolean
  reason?: string
}

/**
 * 与用户的一次交互：模型的提问、表单、确认与能力申请，宿主的危险命令确认与登录墙。说明保留原文与换行；
 * 回答后原位写上回答，运行收尾时没答的标成失效。
 */
export interface InteractionBlock {
  type: 'interaction'
  /** 请求身份，同一张卡的更新原位替换。 */
  id: string
  kind: InteractionKind
  message: string
  options?: InteractionOption[]
  multiple?: boolean
  allowText?: boolean
  fields?: InteractionField[]
  /** 危险命令的操作：命令与它的工作目录。 */
  operation?: { label: string; target?: string }
  status: InteractionStatus
  answer?: InteractionAnswer
}

/** 模型用 `velaros:widget` 交来的小部件：HTML 片段或 SVG，界面在沙箱里显示。 */
export interface WidgetBlock {
  type: 'widget'
  /** 交来它的那次调用的身份，同一个小部件的重放原位替换。 */
  id: string
  title: string
  code: string
  /** 初始高度，像素。 */
  height: number
}

export interface ThinkingBlock {
  type: 'thinking'
  text: string
  streamId?: string
  translatedText?: string
  translatedLocale?: AppLocale
  translationVisible?: boolean
}

export interface ToolCallBlock {
  type: 'tool-call'
  toolCallId: string
  toolName: string
  args: Record<string, unknown>
  /** 工具所属类别，由后端注入，前端直接用于渲染，不再需要工具名映射表 */
  categoryId?: ToolCategoryId
  /** 填入后表示该工具已执行完毕 */
  result?: unknown
  /** 发送给模型前裁剪过的工具结果 */
  serializedResult?: string
  /** 工具结果已移到隐藏的宿主资源文件中 */
  resultStoredExternally?: boolean
  /** 工具执行出错时的错误信息 */
  error?: string
  /** 是否正在执行 */
  isRunning?: boolean
  /** 工具开始执行的客户端时间戳 */
  startedAt?: number
  /** 工具结束执行的客户端时间戳 */
  finishedAt?: number
  /** 工具执行期间流式上报的进度文本，不进入模型历史 */
  progress?: string
  /** 工具执行期间上报的结构化展示标题，不进入模型历史 */
  title?: string
  /** 工具执行期间上报的结构化展示元数据，不进入模型历史 */
  metadata?: Record<string, unknown>
  /** 工具副作用语义，由后端计算后附加，前端无需解析结果 */
  effects?: StreamToolResultEffects
  /** 工具提供给模型读取的图片数据，仅用于聊天界面预览，持久化时会卸载。 */
  modelImage?: StreamToolResultModelImage
}

interface AssistantGeneratedFileBlock {
  type: 'assistant-generated-file'
  id: string
  mediaType: string
  data?: string
  size: number
  filename?: string
  storedExternally?: boolean
}

interface AssistantSourceBlock {
  type: 'assistant-source'
  id: string
  sourceType: 'url'
  url: string
  title?: string
}

export type ContentBlock =
  | TextBlock
  | ThinkingBlock
  | ToolCallBlock
  | ScriptExecutionBlock
  | InteractionBlock
  | WidgetBlock
  | AssistantGeneratedFileBlock
  | AssistantSourceBlock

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

export interface ExecutionProvideGuidanceRequest {
  sessionId: string
  message: SerializedMessage
}

export interface ChatTranslateThinkingResponse {
  text: string
}

export interface ChatSuggestionItem {
  id: string
  title: string
  prompt: string
  reason: string
  confidence: number
}

export interface ChatAbortRequest {
  sessionId: string
}

type ActiveContextArtifactKind = 'plan' | 'decision' | 'requirement'
type ActiveContextArtifactScope = string
type ActiveContextArtifactStatus = 'active' | 'completed' | 'archived'

export interface ActiveContextArtifact {
  id: string
  kind: ActiveContextArtifactKind
  scope: ActiveContextArtifactScope
  status: ActiveContextArtifactStatus
  sessionId: string
  resourceId?: LooseOptional<string>
  title: string
  content: string
  sourceMessageId?: LooseOptional<string>
  metadata?: Record<string, unknown>
  createdAt: number
  updatedAt: number
}

export type ChatGoalLifecycleAction =
  'resume' | 'pause' | 'block' | 'complete' | 'cancel' | 'remove'

export interface ChatUpdateGoalLifecycleResponse {
  goal: ActiveContextArtifact
}

export interface ChatGetGoalLifecycleRequest {
  sessionId: string
}

export interface ChatGetGoalLifecycleResponse {
  goal: Nullable<ActiveContextArtifact>
}

export interface ChatSessionToolResultPayload {
  serializedResult: string
  displayResult: unknown
  toolCallId?: string
  toolName?: string
  payloadRef?: string
  hash?: string
}

export interface ChatSessionPayloadSnapshot {
  sessionId: string
  userMessages: Record<string, SerializedMessage>
  /** assistant 消息的 serialized payload，卸载到文件以减少 localStorage 体积 */
  assistantMessages: Record<string, SerializedMessage>
  toolResults: Record<string, ChatSessionToolResultPayload>
}

export interface ChatPersistSessionPayloadsRequest {
  sessions: ChatSessionPayloadSnapshot[]
}

export interface ChatLoadSessionPayloadRequest {
  sessionId: string
}

// ─── Session State Disk Storage ───────────────────────────────────────────────

/**
 * folder 注册表单条：虚拟文件夹（会话组）元数据的唯一落盘真值。
 * 成员会话不再反范式复制 pin/排序等 folder 级字段。
 */
export interface ChatFolderRegistryEntry {
  id: string
  title: string
  titleManuallyEdited: boolean
  isPinned: boolean
  sidebarOrder: Nullable<number>
  /** 归档时间；null 表示正常显示，非空表示仅在归档页显示。 */
  archivedAt?: LooseOptional<number>
  /** 单独归档的成员；成员仍留在 folder 中，恢复时可回到原位置。 */
  archivedMembers?: Array<{
    memberSessionId: string
    archivedAt: number
  }>
  createdAt: number
  updatedAt: number
  /** 成员会话 id（每个成员一个固定资源范围）。 */
  memberSessionIds: string[]
  /** 当前活跃成员会话 id。 */
  activeMemberSessionId: string
}

/** folder 注册表磁盘快照（storage/chat/folders.json）。 */
export interface ChatFolderRegistrySnapshot {
  version: 1
  /** 当前活跃 folder；启动恢复 = 其 activeMemberSessionId 指向的成员会话。 */
  activeFolderId: string
  folders: ChatFolderRegistryEntry[]
  updatedAt: number
}

/** folder 注册表保存请求（整表覆盖写）。 */
export interface ChatSaveFolderRegistryRequest {
  snapshot: ChatFolderRegistrySnapshot
}

/** 按需加载子 Agent 执行线程详情。 */
export interface ChatLoadWorkerThreadDetailRequest {
  sessionId: string
  threadId: string
}

export interface ChatLoadWorkerThreadDetailResponse {
  workerThread: Nullable<Record<string, unknown>>
}

// ─── 流恢复快照 ─────────────────────────────────────────────────────────────────

export interface ChatStreamSnapshotCursor {
  sessionId: string
  afterSequence?: LooseOptional<number>
}

export interface ChatStreamSnapshotRequest {
  cursors?: ChatStreamSnapshotCursor[]
}

// ─── IPC 事件载荷 ──────────────────────────────────────────────────────────────

export type ChatStreamNoticeEvent = {
  type: 'notice'
  kind: string
  payload: unknown
}

export type ChatStreamEvent =
  | { type: 'state'; payload: StreamStatePayload }
  | ChatStreamNoticeEvent
  | { type: 'end' }
  | { type: 'error'; payload: SerializedError }

/** 持久化后的事件带序号；仅写盘失败通知不进入日志、不参与恢复确认。 */
export type ChatStreamEventEnvelope =
  | { sourceSessionId: string; event: ChatStreamEvent; sequence: number }
  | {
      sourceSessionId: string
      event: Extract<ChatStreamEvent, { type: 'error' }>
      sequence?: never
    }

/**
 * hook 可见性操作的会话选中通知：主进程窗口前置后,让 renderer 把目标会话切成 UI 当前选中
 * （等价侧边栏点击）。sessionId 可为成员 id 或 folder id,renderer 用与 send_task 同一套解析。
 * 没有这一步时 focus/send 只有 OS 级窗口聚焦——已存在会话的界面永远不切换（真机踩坑）。
 */
export interface ChatHookFocusSessionEvent {
  sessionId: string
}

/** hook provide_guidance：向运行中的会话追加用户引导（renderer 负责入会话+持久化）。 */
export interface ChatHookProvideGuidanceEvent {
  peerOrigin?: { sessionId: string; title: Nullable<string>; folderId: string }
  sessionId: string
  messageId: string
  message: string
  timestamp: number
}

/** hook bridge_ping：主进程探测 renderer hook 桥活性的 ping 事件；renderer 收到后以同 nonce 回 pong。 */
export interface ChatHookBridgePingEvent {
  nonce: string
}

/** 已持久化的当前协议事件及其顺序身份。 */
export interface ChatStreamSnapshotItem {
  kind: 'event'
  sequence: number
  event: ChatStreamEvent
}

export interface ChatStreamSnapshot {
  sourceSessionId: string
  isStreaming: boolean
  latestSequence: number
  items: ChatStreamSnapshotItem[]
}
