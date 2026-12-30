import type {
  ActRequestSummary,
  RuntimeNoteContent,
  RuntimeNoteRead,
  WorkspaceEntry,
} from '@velaros-ai/velaros/contracts'
import type { ChatProviderId } from '@velaros-ai/velaros/model/contracts'

import type { VelarHookSendTaskConfig } from './desktopHookContracts'
import type { FeatureSelection } from './features'
import type {
  AppLocale,
  ChatSuggestionItem,
  ExecutionModeId,
  ReasoningLevel,
  SerializedImageAttachment,
  SerializedMessage,
} from './protocol'

/**
 * Desktop 聊天请求：这次提交的一条用户消息，加上本次运行的模型与执行设置。更早的对话在主进程
 * 的会话里，不随请求重发。
 */
export interface ChatSendRequest {
  sessionId: string
  /** 普通工作区为 null，人员会话为 UUID；仅内部 Hook 可省略并读取既有绑定。 */
  personId?: LooseOptional<string>
  message: SerializedMessage
  locale?: AppLocale
  provider?: ChatProviderId
  model?: string
  /** 禁止对本轮主模型的显式 provider/model 做默认回退。 */
  requireExactModel?: boolean
  /** 仅在开启调试时，按本次派发身份在本机内存保留请求。 */
  captureDebugRequest?: boolean
  /** Composer 思考力度 5 档（low/medium/high/xhigh/max）；模型不支持的档由 Platform 退到它支持的最高档。 */
  reasoningLevel?: ReasoningLevel
  executionModes?: ExecutionModeId[]
  /** 会话默认能力引用，与人员默认引用合并，不限制按需加载。 */
  features?: readonly FeatureSelection[]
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

export type ChatGenerateSuggestionsRequest = {
  sessionId: string
  locale: AppLocale
} & (
  | {
      phase: 'new-session'
      /** 发送前的明确人员选择；null 为基础会话，不读取旧执行绑定。 */
      personId: Nullable<string>
      provider?: ChatProviderId
      model?: string
    }
  | {
      phase: 'next-turn'
      /** 已收尾的提交身份，只用于查询本轮工作简报。 */
      inputId: string
    }
)

export interface ChatGenerateSuggestionsResponse {
  suggestions: ChatSuggestionItem[]
  memoryCount: number
}

export interface ChatHookSendTaskEvent {
  /** 仅展示等待中的同伴消息，不启动模型运行。 */
  queued?: boolean
  sessionId: string
  messageId: string
  message: string
  timestamp: number
  /** hook 携带的图片输入（等价 composer 贴图/选图）；renderer 装配进 serialized.imageAttachments。 */
  imageAttachments?: SerializedImageAttachment[]
  hookSubmission?: ChatHookTaskSubmission
  folderId?: LooseOptional<string>
  /** 外部 hook 指定的发送配置覆盖（模型/运行模式/思考力度等）；省略则用目标上下文默认。 */
  config?: VelarHookSendTaskConfig
  /**
   * 非空 = 这条 send 是同组另一条会话投来的同伴消息，不是外部驱动派的任务。
   *
   * renderer 原样落到消息上，下游据此判断「这段 user role 文本不是用户说的」——最要紧的
   * 消费者是记忆证据桥（按 role 判信任级别，不看这个字段就会把机器写的协调消息当用户原话入库）。
   */
  peerOrigin?: LooseOptional<{ sessionId: string; title: Nullable<string> }>
  /**
   * false：目标在后台收下这条消息，界面停在用户正在看的会话上——新成员照样加进对话，但不切过去。
   * 缺省是切过去（外部驱动派任务要看得见）。别的会话交活用 false。
   */
  activate?: LooseOptional<boolean>
}

/** 后台复盘只向当前会话的视图提供技能草稿与已保存的记忆，不进入消息历史。 */
export type ChatReviewItem =
  | { kind: 'skill'; name: string; detail: string; saved: boolean }
  | { kind: 'memory'; scope: 'user' | 'person' | 'project'; statement: string }
export interface ChatReview {
  inputId: string
  items: Array<ChatReviewItem & { id: string }>
}
export interface ChatReviewAnswer {
  sessionId: string
  inputId: string
  id: string
  action: 'approve' | 'cancel' | 'undo'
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
export type { RuntimeNoteContent, WorkspaceEntry }

/** 增量序号只属于指定的私有执行上下文。 */
export interface ChatDebugTraceCursor {
  contextId: string
  sequence: number
}

export interface ChatDebugContext {
  id: string
  personId: Nullable<string>
  createdAt: number
  isCurrent: boolean
}

/** 省略 contextId 跟随当前执行上下文；branch 省略时读取该上下文的根会话。 */
export interface ChatDebugTraceRequest {
  sessionId: string
  contextId?: string
  branch?: string
  cursor?: ChatDebugTraceCursor
  /** 仅调试面板倒序分批读取。0 从最新开始，其余值为不包含的上一页首序号。 */
  recentBefore?: number
  /** 仅展开更多统计时读取跨支线的辅助请求，不重复读取回合。 */
  auxiliaryOnly?: boolean
  /** 面板只统计模块方法，不读取调用入参、结果和进程输出。 */
  methodsOnly?: boolean
  /** 按请求序号读取单回合完整正文；省略时只返回有界摘要。 */
  detailSequence?: number
}

/** 回合里的一次能力调用：状态与外部效果，完整入参与返回（或错误）。 */
interface ChatDebugCall {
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
  language?: 'node' | 'shell' | 'python' | 'other'
  processOutput?: string
  processOutputTruncated?: boolean
  collection?: 'paused' | 'reused' | 'collected'
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'unknown'
  failure: Nullable<{ code: string; message: string; line: Nullable<number> }>
  durationMs: Nullable<number>
  source: string
  sourceTruncated: boolean
  blobName?: string
  calls: ChatDebugCall[]
}

/** 一次收尾检查：没通过时 reason 以原因码开头，recovery 是运行接下来怎么办。 */
export interface ChatDebugCompletion {
  completed: boolean
  reason: Nullable<string>
  recovery: Nullable<string>
}

/** 这一回合派发或续跑的一段子任务；它自己的回合按 sessionId 当支线读。 */
export interface ChatDebugAgent {
  title?: string
  id: string
  sessionId: string
  profile: string
  status: string
  task: string
  error: Nullable<string>
  answer: string
  durationMs: Nullable<number>
}

/** 一次模型请求和它引出的执行，包含有界请求元数据与回复原文。 */
export interface ChatDebugTurn {
  turnId: string
  runId: string
  /** 原始请求归档时间，旧记录可能缺失。 */
  requestedAt?: string
  /** 从 1 起的回合号。 */
  turn: number
  repair: number
  /** 请求记录的序号，用于增量刷新。 */
  sequence: number
  model: Nullable<string>
  /** 发送准入时的输入计量与输出预留。 */
  admission: {
    inputTokens: Nullable<number>
    precision: Nullable<'exact' | 'estimate'>
    outputTokens: Nullable<number>
  }
  dispatched?: boolean
  /** 供应方报告的用量；没收到时为 null。 */
  usage: Nullable<{
    inputTokens: number
    outputTokens: number
    cacheReadTokens: Nullable<number>
    cacheWriteTokens: Nullable<number>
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
  /** 模型写给用户的话。 */
  message: string
  done: boolean
  executions: ChatDebugExecution[]
  /** 这一回合登记的持续观察：updated、unchanged、cleared、rejected。 */
  observe: Nullable<{ status: string; failure: Nullable<string> }>
  agents: ChatDebugAgent[]
  completions: ChatDebugCompletion[]
  /** 这一回合运行状态的先后（thinking、executing……）。 */
  states: string[]
  gaps: string[]
  detail: ChatDebugTurnDetail
}

/** 一个会话的模型回合（按先后）与根会话的支线。 */
export interface ChatDebugTracePage {
  /** 当前任务的辅助请求，跨支线去重，不含请求或回复正文。 */
  auxiliary?: LooseOptional<{
    skippedPreflight: Nullable<string>
    requests: Array<{
      purpose: string
      model: Nullable<string>
      durationMs: Nullable<number>
      inputTokens: Nullable<number>
      outputTokens: Nullable<number>
      cacheReadTokens: Nullable<number>
      adopted: Nullable<boolean>
      truncated: boolean
      failed: boolean
      suggestions: Nullable<number>
      memoryResult?: 'pending' | 'saved' | 'skipped' | 'failed'
      skillResult?: 'pending' | 'saved' | 'declined' | 'skipped' | 'failed'
    }>
  }>
  /** 实际读取的私有执行上下文；会话尚未执行时为空。 */
  contextId: Nullable<string>
  contexts: readonly ChatDebugContext[]
  /** 完整正文仅在显式读取单回合时返回。 */
  fullContent?: boolean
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

/** 一个回合的请求元数据、指令来源、模型回复原文与协议判定。 */
export interface ChatDebugTurnDetail {
  request: Nullable<ActRequestSummary>
  /** 仅按需交付实际模型输入，不包含连接配置。 */
  rawRequest?: string
  /** 请求直接引用的来源清单；缺失时为空，不用当前配置补造。 */
  instructionManifest: string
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
