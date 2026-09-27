import type { ChatProviderId } from '@velaros-ai/model/contracts'
import type {
  RuntimeNoteContent,
  RuntimeNoteRead,
  RuntimeNoteRetention,
  WorkspaceEntry,
} from '@velaros-ai/velaros/contracts'

import type { DesktopCapabilityScope } from './desktopCapabilityContracts'
import type { VelarHookSendTaskConfig } from './desktopHookContracts'
import type {
  AppLocale,
  ChatGenerateSuggestionsRequest as KernelChatGenerateSuggestionsRequest,
  ChatGenerateSuggestionsResponse as KernelChatGenerateSuggestionsResponse,
  ChatHookSendTaskEvent as KernelChatHookSendTaskEvent,
  ChatTranslateThinkingRequest as KernelChatTranslateThinkingRequest,
  ExecutionModeId,
  ReasoningLevel,
  SerializedMessage,
} from './protocol'

/**
 * Desktop 聊天请求：这次提交的一条用户消息，加上本次运行的模型与执行设置。更早的对话在主进程
 * 的会话里，不随请求重发。
 */
export interface ChatSendRequest {
  sessionId: string
  message: SerializedMessage
  locale?: AppLocale
  provider?: ChatProviderId
  model?: string
  /** Hook/Agent Lab 专用：禁止对显式 provider/model 做默认回退。 */
  requireExactModel?: boolean
  /** Composer 思考力度 5 档（low/medium/high/xhigh/max）；模型不支持的档由 Platform 退到它支持的最高档。 */
  reasoningLevel?: ReasoningLevel
  executionModes?: ExecutionModeId[]
  workspaceRoot?: LooseOptional<string>
  space?: DesktopCapabilityScope
  /** 外部 Hook 的投递票据；main 接管本请求后才确认 send_task 已接受。 */
  hookSubmission?: ChatHookTaskSubmission
}

export interface ChatHookTaskSubmission {
  commandId: string
  deliveryId: string
}

export interface ChatHookTaskFailureRequest extends ChatHookTaskSubmission {
  error: string
}

export interface ChatTranslateThinkingRequest extends Omit<
  KernelChatTranslateThinkingRequest,
  'provider'
> {
  provider?: ChatProviderId
}

export interface ChatGenerateSuggestionsRequest extends Omit<
  KernelChatGenerateSuggestionsRequest,
  'provider' | 'resourceId' | 'scope' | 'scopeHint' | 'scopeMetadata'
> {
  space?: DesktopCapabilityScope
  workspaceRoot?: string
  browserSiteUrl?: string
  workspaceHint?: string
  provider?: ChatProviderId
}

export interface ChatGenerateSuggestionsResponse extends Omit<
  KernelChatGenerateSuggestionsResponse,
  'sourceCount'
> {
  memoryCount: number
}

export interface ChatHookSendTaskEvent extends Omit<
  KernelChatHookSendTaskEvent,
  'capabilityContext' | 'config'
> {
  hookSubmission?: ChatHookTaskSubmission
  workspaceRoot?: LooseOptional<string>
  space?: DesktopCapabilityScope
  folderId?: LooseOptional<string>
  browserSiteUrl?: LooseOptional<string>
  config?: VelarHookSendTaskConfig
  /**
   * 非空 = 这条 send 是同组另一条会话投来的同伴消息，不是外部驱动派的任务。
   *
   * renderer 原样落到消息上，下游据此判断「这段 user role 文本不是用户说的」——最要紧的
   * 消费者是记忆证据桥（按 role 判信任级别，不看这个字段就会把机器写的协调消息当用户原话入库）。
   */
  peerOrigin?: LooseOptional<{ sessionId: string; title: Nullable<string>; folderId: string }>
  /**
   * false：目标在后台收下这条消息，界面停在用户正在看的会话上——新成员照样加进对话，但不切过去。
   * 缺省是切过去（外部驱动派任务要看得见）。别的会话交活用 false。
   */
  activate?: LooseOptional<boolean>
}

/** 当前 Platform 笔记目录请求。 */
export interface ChatListWorkingNotesRequest {
  sessionId: string
  after?: string
  limit?: number
}
/** 当前目录页，已归档笔记仍保留在目录中。 */
export interface ChatWorkingNotesPage {
  items: readonly WorkspaceEntry[]
  nextAfter: Nullable<string>
}
/** 确定版本的笔记正文页请求。 */
export interface ChatReadWorkingNoteRequest extends RuntimeNoteRead {
  sessionId: string
}
/** 归档或恢复同一笔记。 */
export interface ChatSetWorkingNoteResidentRequest extends RuntimeNoteRetention {
  sessionId: string
}
export type { RuntimeNoteContent, WorkspaceEntry }

/** 调试面板读一个会话的模型回合：branch 省略读根会话，给了就读它的一条支线；after 给了只要这个请求序号之后的回合。 */
export interface ChatDebugTraceRequest {
  sessionId: string
  branch?: string
  after?: number
}

/** 回合里的一次能力调用：状态与外部效果，入参和返回（或错误）各截一段。 */
export interface ChatDebugCall {
  module: string
  operation: string
  status: 'pending' | 'succeeded' | 'failed' | 'cancelled'
  effect: 'none' | 'committed' | 'partial' | 'unknown'
  input: string
  output: string
  truncated: boolean
}

/** 回合里跑的一段程序：execute 是这一回合派发的，observe 是请求发出前运行、结果进了这一帧的那次观察。 */
export interface ChatDebugExecution {
  executionId: string
  kind: 'execute' | 'observe'
  status: 'running' | 'succeeded' | 'failed' | 'cancelled' | 'unknown'
  failure: Nullable<{ code: string; message: string; line: Nullable<number> }>
  durationMs: Nullable<number>
  source: string
  sourceTruncated: boolean
  calls: ChatDebugCall[]
}

/** 一次收尾检查：没通过时 reason 以原因码开头，recovery 是运行接下来怎么办。 */
export interface ChatDebugVerification {
  completed: boolean
  verified: boolean
  reason: Nullable<string>
  recovery: Nullable<string>
}

/** 这一回合派发或续跑的一段子任务；它自己的回合按 sessionId 当支线读。 */
export interface ChatDebugAgent {
  id: string
  sessionId: string
  profile: string
  status: string
  task: string
  error: Nullable<string>
  answer: string
  durationMs: Nullable<number>
}

/** 一次模型请求和它引出的执行；请求与回复的原文按 sequence 另取。 */
export interface ChatDebugTurn {
  turnId: string
  runId: string
  /** 从 1 起的回合号。 */
  turn: number
  repair: number
  /** 请求记录的序号：取这一回合的原文、增量刷新时交回。 */
  sequence: number
  model: Nullable<string>
  /** 发送准入时的输入计量与输出预留。 */
  admission: {
    inputTokens: Nullable<number>
    precision: Nullable<'exact' | 'estimate'>
    outputTokens: Nullable<number>
  }
  /** 供应方报告的用量；没收到时为 null。 */
  usage: Nullable<{
    inputTokens: number
    outputTokens: number
    cacheReadTokens: number
    cacheWriteTokens: number
  }>
  timing: {
    observationMs: Nullable<number>
    contextMs: Nullable<number>
    modelMs: Nullable<number>
    firstTextMs: Nullable<number>
  }
  /** 回复接纳与否：accepted、rejected；还没有回复时为 null。 */
  response: Nullable<string>
  /** 回复停下的原因（stop、length……）。 */
  finish: Nullable<string>
  /** 回复被拒的原因。 */
  error: Nullable<string>
  /** 模型写给用户的话（截一段）。 */
  message: string
  done: boolean
  executions: ChatDebugExecution[]
  /** 这一回合登记的持续观察：updated、unchanged、cleared、rejected。 */
  observe: Nullable<{ status: string; failure: Nullable<string> }>
  agents: ChatDebugAgent[]
  verifications: ChatDebugVerification[]
  /** 这一回合运行状态的先后（thinking、executing……）。 */
  states: string[]
  gaps: string[]
}

/** 一个会话的模型回合（按先后）与根会话的支线。 */
export interface ChatDebugTracePage {
  /** 这次读的会话：根会话或它的一条支线。 */
  sessionId: string
  /** 根会话当前任务的支线：子任务、搜索与整理各自的会话。 */
  branches: Array<{
    sessionId: string
    kind: 'search' | 'agent' | 'context'
    status: 'active' | 'closed'
  }>
  turns: ChatDebugTurn[]
  /** 超出上限、没有带回的最早几个回合。 */
  omitted: number
}

/** 取一个回合的原文。 */
export interface ChatDebugTurnDetailRequest {
  sessionId: string
  branch?: string
  sequence: number
}

/** 一个回合的原文：封存请求的系统指令与消息、模型回复原文与协议判定，各自可能截断。 */
export interface ChatDebugTurnDetail {
  fingerprint: Nullable<string>
  system: string
  systemTruncated: boolean
  messages: string
  messagesTruncated: boolean
  mediaOmitted: boolean
  response: string
  responseTruncated: boolean
  decision: string
  decisionTruncated: boolean
}

/** 用户目标操作针对读取到的版本，防止延迟点击修改新目标。 */
export interface ChatUpdateGoalLifecycleRequest {
  sessionId: string
  action: 'resume' | 'pause' | 'block' | 'complete' | 'cancel' | 'remove'
  baseRevision: number
}
