/**
 * 聊天页组合器表面钩子的共享输入契约。
 *
 * 依赖共享类型、聊天运行时类型、聊天输入类型和模型选项工具。
 */
import type {
  ChatInputManualTestPromptOption, ChatInputSkillDetailHandler, } from '@velaros-ai/conversation-ui/composer'
import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  AppLocale,
  ChatPromptFeatureId,
  SkillSummary,
} from '@velaros-ai/core/types'
import type { AgentProviderRuntimeConfig, ChatProviderId } from '@velaros-ai/model-runtime/contracts'

import type { ChatConfig } from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import type { StartNewChatOptions } from '@hooks/chat/runtime/hooks/useChat/chatContext'
import type {
  ChatComposerSubmission,
  ChatMessage,
  ChatRuntimeState,
  ChatSession,
} from '@hooks/chat/runtime/models/chatTypes'

import type { ChatComposerCapabilities } from './buildChatPageComposerControl'

export interface UseChatPageComposerSurfaceParams {
  composerCapabilities?: ChatComposerCapabilities
  clearPreflightNotice: () => void
  config: ChatConfig
  currentSession: ChatSession
  composerWorkspaceSpace?: WorkspaceSpaceKind
  isModelSaving: boolean
  isStreaming: boolean
  locale: AppLocale
  lockedPromptFeatures?: ChatPromptFeatureId[]
  manualTestPrompts?: ChatInputManualTestPromptOption[]
  messages: ChatMessage[]
  onOpenSkillDetail?: ChatInputSkillDetailHandler
  placeholder: string
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  queuedMessages: ChatMessage[]
  runtime: ChatRuntimeState
  sendMessage: (submission: ChatComposerSubmission) => Promise<void>
  startNewChat?: (options?: StartNewChatOptions) => string
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  developerContext?: LooseOptional<AgentDeveloperContext>
  setSessionModelSelection: (
    provider: ChatProviderId,
    model: string,
    defaultSelection: {
      provider: ChatProviderId
      model: string
    }
  ) => void
  setSessionGoalMode: (enabled: ChatSession['goalMode']) => void
  setSessionPureChatMode?: (enabled: ChatSession['pureChatMode']) => void
  skills: SkillSummary[]
  stopStreaming: () => void
  validateBeforeSend: () => Promise<boolean>
}
