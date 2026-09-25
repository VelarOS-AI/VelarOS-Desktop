import type {
  RuntimeNoteRead,
  RuntimeNoteRetention,
  RuntimeNoteContent,
  WorkspaceEntry,
} from '@velaros-ai/velaros/contracts'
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
import type { ChatProviderId } from '@velaros-ai/model/contracts'

import type { DesktopCapabilityScope } from './desktopCapabilityContracts'
import type { VelarHookSendTaskConfig } from './desktopHookContracts'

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
  /** Composer 思考力度 5 档（off/low/medium/high/ultra）。 */
  reasoningLevel?: ReasoningLevel
  executionModes?: ExecutionModeId[]
  workspaceRoot?: LooseOptional<string>
  space?: DesktopCapabilityScope
  /** 外部 Hook 的投递票据；main 接管本请求后才确认 send_task 已接受。 */
  hookSubmission?: ChatHookTaskSubmission
  /** 非空 = 这是一条撤回消息。 */
  revert?: ChatSendRevert
}

/** 撤回消息随请求带给主进程的信息。 */
export interface ChatSendRevert {
  /** 被撤回的第一条用户消息的发送时间（毫秒）：那之后建立的目标随撤回作废。 */
  since: number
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
  nextAfter: string | null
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

/** 用户目标操作针对读取到的版本，防止延迟点击修改新目标。 */
export interface ChatUpdateGoalLifecycleRequest {
  sessionId: string
  action: 'resume' | 'pause' | 'block' | 'complete' | 'cancel' | 'remove'
  baseRevision: number
}
