/**
 * 聊天页组合器表面钩子的共享输入契约。
 *
 * 依赖共享类型、聊天运行时类型、聊天输入类型和模型选项工具。
 */
import type { ChatConfig } from '@velaros/ipc'
import type { AppLocale } from '@velaros/ipc/protocol'

import type { AgentProviderRuntimeConfig, ChatProviderId } from '@velaros-ai/model/contracts'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import type { StartNewChatOptions } from '@/hooks/chat/runtime/hooks/useChat/chatContext'
import type {
  ChatComposerSubmission,
  ChatMessage,
  ChatRuntimeState,
  ChatSession,
} from '@/hooks/chat/runtime/models/chatTypes'

export interface UseChatPageComposerSurfaceParams {
  clearPreflightNotice: () => void
  config: ChatConfig
  currentSession: ChatSession
  composerWorkspaceSpace?: WorkspaceSpaceKind
  isModelSaving: boolean
  isStreaming: boolean
  locale: AppLocale
  messages: ChatMessage[]
  placeholder: string
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  queuedMessages: ChatMessage[]
  runtime: ChatRuntimeState
  sendMessage: (
    submission: ChatComposerSubmission,
    options?: { sessionId?: LooseOptional<string> }
  ) => Promise<boolean>
  startNewChat?: (options?: StartNewChatOptions) => string
  setSessionModelSelection: (
    provider: ChatProviderId,
    model: string,
    defaultSelection: {
      provider: ChatProviderId
      model: string
    }
  ) => void
  setSessionGoalMode: (enabled: ChatSession['goalMode']) => void
  stopStreaming: () => void
  validateBeforeSend: () => Promise<boolean>
}
