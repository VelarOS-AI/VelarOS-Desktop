/**
 * Shared input contract for ChatPage composer surface hooks.
 *
 * Depends on: `@shared/types`, `@hooks/chat/runtime/models/chatTypes`,
 * `@components/chat/composer/chatInputTypes`, `@utils/model/modelOptions.utils`.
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

export interface UseChatPageComposerSurfaceParams {
  agentExperienceMode: AgentExperienceMode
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
  setSessionToolSurfaceProfile: (profile: ChatSession['toolSurfaceProfile']) => void
  setSessionRunProfile: (profile: ChatSession['runProfile']) => void
  skills: AgentSkillConfig[]
  stopStreaming: () => void
  validateBeforeSend: () => Promise<boolean>
}
