import type {
  ChatGenerateSuggestionsRequest as KernelChatGenerateSuggestionsRequest,
  ChatGenerateSuggestionsResponse as KernelChatGenerateSuggestionsResponse,
  ChatHookSendTaskEvent as KernelChatHookSendTaskEvent,
  ChatSendRequest as KernelChatSendRequest,
  ChatSummarizeForHandoffRequest as KernelChatSummarizeForHandoffRequest,
  ChatTranslateThinkingRequest as KernelChatTranslateThinkingRequest,
  ChatTurnContextPeekRequest as KernelChatTurnContextPeekRequest,
  TurnContextPeekSnapshot as KernelTurnContextPeekSnapshot,
} from '@velaros-ai/agent/protocol'
import type { ChatProviderId } from '@velaros-ai/model/contracts'

import type { AgentEngineId, AgentEngineTurnOverrides } from './desktopAgentEngineContracts'
import type { DesktopCapabilityScope } from './desktopCapabilityContracts'
import type { VelarHookSendTaskConfig } from './desktopHookContracts'

/**
 * Desktop 聊天请求。Kernel 只接收不透明的能力作用域与资源标识，
 * system、project、browser 等产品界面映射由 Desktop 持有。
 */
export interface ChatSendRequest extends Omit<
  KernelChatSendRequest,
  'provider' | 'resourceId' | 'scope'
> {
  /** 外部 Hook 的投递票据；main 接管本请求后才确认 send_task 已接受。 */
  hookSubmission?: ChatHookTaskSubmission
  workspaceRoot?: LooseOptional<string>
  space?: DesktopCapabilityScope
  provider?: ChatProviderId
  /** Hook/Agent Lab 专用：禁止对显式 provider/model 做默认回退。 */
  requireExactModel?: boolean
  /**
   * 外部引擎会话的本轮覆盖项（模型 / 推理档 / 语气 / 目标模式）。
   *
   * 与同请求里的 `provider` / `model` / `reasoningLevel` / `runProfile` **互不相干**：那几格是
   * Velar 自己执行链的参数，外部引擎一个都不读。放成独立一格而不是复用它们，是为了让
   * 「这条会话由谁执行」在类型上就分得清——复用会让 engine 会话看起来配好了模型，实际全丢。
   */
  engineOverrides?: AgentEngineTurnOverrides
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

export interface ChatSummarizeForHandoffRequest extends Omit<
  KernelChatSummarizeForHandoffRequest,
  'provider' | 'scopeHint'
> {
  workspaceHint?: string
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

export interface ChatTurnContextPeekRequest extends Omit<
  KernelChatTurnContextPeekRequest,
  'scope'
> {
  space: DesktopCapabilityScope
}

export interface TurnContextPeekSnapshot extends Omit<KernelTurnContextPeekSnapshot, 'scope'> {
  space: DesktopCapabilityScope
  sources?: Array<{ sourceId: string; paused: boolean }>
  usedSources?: Array<{ sourceId: string; label: string }>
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
  /** engine 空间新建成员的外部引擎 id；renderer 据此给新成员落执行体绑定。 */
  engineId?: LooseOptional<AgentEngineId>
  config?: VelarHookSendTaskConfig
  /**
   * 非空 = 这条 send 是同组另一条会话投来的同伴消息，不是外部驱动派的任务。
   *
   * renderer 原样落到消息上，下游据此判断「这段 user role 文本不是用户说的」——最要紧的
   * 消费者是记忆证据桥（按 role 判信任级别，不看这个字段就会把机器写的协调消息当用户原话入库）。
   */
  peerOrigin?: LooseOptional<{ sessionId: string; title: Nullable<string>; folderId: string }>
}
