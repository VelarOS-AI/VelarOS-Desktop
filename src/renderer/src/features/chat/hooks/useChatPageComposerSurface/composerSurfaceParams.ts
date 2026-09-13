/**
 * 聊天页组合器表面钩子的共享输入契约。
 *
 * 依赖共享类型、聊天运行时类型、聊天输入类型和模型选项工具。
 */
import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  AppLocale,
  ChatPromptFeatureId,
  SkillSummary,
} from '@velaros-ai/agent/protocol'
import type { AgentProviderRuntimeConfig, ChatProviderId } from '@velaros-ai/model/contracts'
import type {
  ChatInputManualTestPromptOption,
  ChatInputSkillDetailHandler,
} from '@velaros-ai/ui/conversation/composer'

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
  sendMessage: (
    submission: ChatComposerSubmission,
    options?: { sessionId?: LooseOptional<string> }
  ) => Promise<boolean>
  startNewChat?: (options?: StartNewChatOptions) => string
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  /** 产品表面强制选中的 capability Skill；仅对非纯聊天轮次生效。 */
  productSkillIds?: readonly string[]
  /** 已格式化并受预算约束的产品数据快照，作为独立 serialized text block 发送。 */
  surfaceContextBlock?: string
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
  /** 已安装技能目录；`null` = 主进程的目录还没到（见 useInstalledSkills）。 */
  skills: Nullable<SkillSummary[]>
  stopStreaming: () => void
  validateBeforeSend: () => Promise<boolean>
}
