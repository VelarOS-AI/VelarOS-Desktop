import type {
  ChatGenerateSuggestionsRequest as KernelChatGenerateSuggestionsRequest,
  ChatGenerateSuggestionsResponse as KernelChatGenerateSuggestionsResponse,
  ChatHookSendTaskEvent as KernelChatHookSendTaskEvent,
  ChatSendRequest as KernelChatSendRequest,
  ChatSummarizeForHandoffRequest as KernelChatSummarizeForHandoffRequest,
  ChatTranslateThinkingRequest as KernelChatTranslateThinkingRequest,
  ChatTurnContextPeekRequest as KernelChatTurnContextPeekRequest,
  TurnContextPeekSnapshot as KernelTurnContextPeekSnapshot,
} from '@velaros-ai/core/types'
import type { ChatProviderId } from '@velaros-ai/model/contracts'

import type { AgentEngineId } from './desktopAgentEngineContracts'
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
  workspaceRoot?: LooseOptional<string>
  space?: DesktopCapabilityScope
  provider?: ChatProviderId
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
}

export interface ChatHookSendTaskEvent extends Omit<
  KernelChatHookSendTaskEvent,
  'capabilityContext' | 'config'
> {
  workspaceRoot?: LooseOptional<string>
  space?: DesktopCapabilityScope
  folderId?: LooseOptional<string>
  browserSiteUrl?: LooseOptional<string>
  /** engine 空间新建成员的外部引擎 id；renderer 据此给新 folder 落 executionBinding。 */
  engineId?: LooseOptional<AgentEngineId>
  config?: VelarHookSendTaskConfig
}
