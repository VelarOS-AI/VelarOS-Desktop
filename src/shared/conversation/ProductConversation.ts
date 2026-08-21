import type {
  ChatMessage as KernelChatMessage,
  ChatPromptFeatureId,
  ContentBlock as KernelContentBlock,
  ConversationCardResolution,
  ReasoningLevel,
} from '@velaros-ai/agent/protocol'
import type { BrowserElementSelection } from '@velaros-ai/browser/core/contracts'
import type { ChatProviderId } from '@velaros-ai/model/contracts'

import type { WorkspaceSpaceKind } from '../capabilities/DesktopCapabilityScopes'

/**
 * Desktop 自持的产品会话块。
 *
 * Kernel 只负责传输通用 notice 信封，不拥有 Desktop 的定时任务、建议任务、系统工具安装或
 * 工作区授权 UI。renderer 在组合边界把 notice payload 投影为这些数据对象，再交给
 * conversation-ui 的具名 slot；依赖方向始终是 Agent/Kernel -> Desktop -> UI。
 */

export interface ProductConversationLocalizedText {
  'zh-CN': string
  'en-US': string
}

export interface ProductConversationSystemToolAlternative {
  id: string
  label: ProductConversationLocalizedText
  description: ProductConversationLocalizedText
  draft: ProductConversationLocalizedText
}

export interface ProductConversationSystemToolInstallSuggestion {
  id: string
  toolId: string
  label: string
  command: string
  packageName: string
  reason: string
  installCommand: Nullable<string>
  installAvailable: boolean
  detectedAt: number
  triggeredBy: {
    scope: 'project' | 'system'
    command: string
  }
  alternatives?: ProductConversationSystemToolAlternative[]
}

export interface ProductConversationScheduledTaskProposal {
  id: string
  name: string
  prompt: string
  scheduleText?: LooseOptional<string>
  rrule?: LooseOptional<string>
  timezone?: LooseOptional<string>
  workspaceRoot?: LooseOptional<string>
  space?: LooseOptional<WorkspaceSpaceKind>
  browserUrl?: LooseOptional<string>
  provider?: LooseOptional<ChatProviderId>
  model?: LooseOptional<string>
  reasoningLevel?: LooseOptional<ReasoningLevel>
  promptFeatures?: LooseOptional<ChatPromptFeatureId[]>
  goalMode?: LooseOptional<boolean>
  createdAt: number
}

export interface ProductConversationFlaggedTaskSuggestion {
  id: string
  title: string
  tldr: string
  prompt: string
  files: string[]
  workspaceRoot: Nullable<string>
  /** Mod 可贡献不在 Desktop 预制闭集中的空间；持久化层必须原样保留该不透明 id。 */
  space: Nullable<string>
  createdAt: number
}

export interface ProductConversationProjectAutoApprovalNotice {
  id: string
  path: string
  reason: string
  action: 'add' | 'mutation'
  message: string
  approvedAt: number
}

export interface ProductConversationSystemToolInstallBlock {
  type: 'system-tool-install-suggestion'
  suggestion: ProductConversationSystemToolInstallSuggestion
}

export interface ProductConversationScheduledTaskProposalBlock {
  type: 'scheduled-task-proposal'
  proposal: ProductConversationScheduledTaskProposal
  /** 结算记录（单源）：有值即「已创建」，重载后不再复活成可提交状态。 */
  resolution?: ConversationCardResolution
}

export interface ProductConversationFlaggedTaskBlock {
  type: 'flagged-task'
  suggestion: ProductConversationFlaggedTaskSuggestion
}

export interface ProductConversationProjectAutoApprovalBlock {
  type: 'project-auto-approval'
  notice: ProductConversationProjectAutoApprovalNotice
}

export type ProductConversationBlock =
  | ProductConversationSystemToolInstallBlock
  | ProductConversationScheduledTaskProposalBlock
  | ProductConversationFlaggedTaskBlock
  | ProductConversationProjectAutoApprovalBlock

/**
 * Desktop 会话账本保留 Kernel 通用块，并追加 Desktop 产品块。
 * UI 不能直接消费这组类型，必须经过 renderer composition boundary 的单向投影。
 */
export type ProductConversationContentBlock = KernelContentBlock | ProductConversationBlock

export interface ProductConversationMessage extends Omit<KernelChatMessage, 'blocks'> {
  blocks: ProductConversationContentBlock[]
  browserElementSelections?: BrowserElementSelection[]
  /** @deprecated 旧 renderer 命名；新 Kernel 字段为 serializedStoredExternally。 */
  serializedStoredInWorkspace?: boolean
}
