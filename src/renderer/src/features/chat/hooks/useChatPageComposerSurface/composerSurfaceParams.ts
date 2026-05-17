/**
 * Shared input contract for ChatPage composer surface hooks.
 *
 * Depends on: `@shared/types`, `@hooks/chat/runtime/models/chatTypes`,
 * `@components/chat/composer/chatInputTypes`, `@utils/model/modelOptions.utils`.
 */
import type {
  AgentDeveloperContext,
  AgentExperienceMode,
  AgentSkillConfig,
  AppLocale,
  ChatConfig,
  ChatMessage,
} from '@shared/types'
import type { ChatInputManualTestPromptOption } from '@components/chat/composer/chatInputTypes'
import type {
  ChatComposerSubmission,
  ChatRuntimeState,
  ChatSession,
} from '@hooks/chat/runtime/models/chatTypes'
import type { ModelSelectOption } from '@utils/model/modelOptions.utils'

export interface UseChatPageComposerSurfaceParams {
  agentExperienceMode: AgentExperienceMode
  clearPreflightNotice: () => void
  config: ChatConfig
  currentSession: ChatSession
  isModelSaving: boolean
  isStreaming: boolean
  locale: AppLocale
  manualTestPrompts?: ChatInputManualTestPromptOption[]
  messages: ChatMessage[]
  modelOptions: ModelSelectOption[]
  placeholder: string
  queuedMessages: ChatMessage[]
  runtime: ChatRuntimeState
  sendMessage: (submission: ChatComposerSubmission) => Promise<void>
  developerContext?: LooseOptional<AgentDeveloperContext>
  setSessionModel: (model: string, defaultModel: string) => void
  setSessionTeamStrategy: (strategy: ChatSession['teamStrategy']) => void
  skills: AgentSkillConfig[]
  stopStreaming: () => void
  validateBeforeSend: () => Promise<boolean>
}
