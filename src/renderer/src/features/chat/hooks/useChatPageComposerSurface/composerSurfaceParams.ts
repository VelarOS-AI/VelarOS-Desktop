/**
 * 聊天页组合器表面钩子的共享输入契约。
 *
 * 依赖共享类型、聊天运行时类型、聊天输入类型和模型选项工具。
 */
import type {
  AgentDeveloperContext,
  AgentExperienceMode,
  AgentProviderRuntimeConfig,
  AgentSkillConfig,
  AgentSurfaceId,
  AppLocale,
  ChatConfig,
  ChatMessage,
  ChatPromptFeatureId,
  ChatProviderId,
} from '@shared/types'
import type { ChatInputManualTestPromptOption } from '@components/chat/composer/chatInputTypes'
import type {
  ChatComposerSubmission,
  ChatRuntimeState,
  ChatSession,
} from '@hooks/chat/runtime/models/chatTypes'

import type { ChatComposerCapabilities } from './buildChatPageComposerControl'

export interface UseChatPageComposerSurfaceParams {
  agentExperienceMode: AgentExperienceMode
  composerCapabilities?: ChatComposerCapabilities
  clearPreflightNotice: () => void
  config: ChatConfig
  currentSession: ChatSession
  isModelSaving: boolean
  isStreaming: boolean
  locale: AppLocale
  lockedPromptFeatures?: ChatPromptFeatureId[]
  manualTestPrompts?: ChatInputManualTestPromptOption[]
  messages: ChatMessage[]
  placeholder: string
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  queuedMessages: ChatMessage[]
  runtime: ChatRuntimeState
  sendMessage: (submission: ChatComposerSubmission) => Promise<void>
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
  setSessionAgentExperienceMode: (mode: ChatSession['agentExperienceMode']) => void
  setSessionPermissionApprovalMode: (mode: ChatSession['permissionApprovalMode']) => void
  setSessionThinkingDepth: (strategy: ChatSession['thinkingDepth']) => void
  setSessionAutoMemoryEnabled: (enabled: ChatSession['autoMemoryEnabled']) => void
  setSessionToolSurfaceProfile: (profile: ChatSession['toolSurfaceProfile']) => void
  setSessionRunProfile: (profile: ChatSession['runProfile']) => void
  skills: AgentSkillConfig[]
  stopStreaming: () => void
  validateBeforeSend: () => Promise<boolean>
}
