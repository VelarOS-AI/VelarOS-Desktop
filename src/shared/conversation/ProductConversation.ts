import type {
  ChatMessage as KernelChatMessage,
  ContentBlock as KernelContentBlock,
  ConversationCardResolution,
  ReasoningLevel,
} from '@velaros/ipc/protocol'
import type { BrowserElementSelection } from '@velaros-ai/velaros/browser/contracts'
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

/**
 * 这条消息是同组另一条会话投来的，不是用户敲的。
 *
 * 存在的理由是**信任级别**，不是显示：协议里只有 user / assistant 两种 role，同伴消息只能落成
 * user role，而下游按 role 判信任（user → user_stated）。没有这个标记，一段机器写的、还带
 * 祈使句的协调消息会被记忆证据桥当成用户原话入库，之后被 `memory.recall` 自动注回上下文——
 * 与 `system-notice` 当年要解决的是同一个病（见 `ChatService.toMemoryHostSessionSnapshot`）。
 *
 * 为什么不复用 `conversationKind: 'system-notice'`：那个取值会同时把消息排除出
 * `isConversationTurnInputMessage`，而后者驱动分页、回卷与「最近一次用户请求」。同伴消息**确实
 * 会起一轮真实执行**，把它排除掉是另一个方向的错。所以信任轴单独用这个字段表达。
 */
export interface ProductConversationPeerOrigin {
  /** 发信同伴的成员会话 id。 */
  sessionId: string
  /** 发信同伴的会话标题；manifest 尚未落盘时为 null。 */
  title: Nullable<string>
  /** 双方所在的对话组 id。 */
  folderId: string
}

/**
 * 撤回：这条用户消息作废了从 `fromMessageId` 起的几轮对话。记录照常保留（revert 而不是 reset），
 * 模型从这条消息里知道那几轮不算数；它照样起一轮，和同伴署名一样是独立的一根轴。
 */
export interface ProductConversationRevert {
  /** 被撤回的第一条用户消息。 */
  fromMessageId: string
  /** 撤回的用户轮次数。 */
  turnCount: number
}

export interface ProductConversationMessage extends Omit<KernelChatMessage, 'blocks'> {
  blocks: ProductConversationContentBlock[]
  browserElementSelections?: BrowserElementSelection[]
  /** 非空 = 这条 user role 消息来自同组同伴，不是用户本人。 */
  peerOrigin?: ProductConversationPeerOrigin
  /** 非空 = 这条用户消息撤回了此前的几轮。 */
  revertOf?: ProductConversationRevert
}

/**
 * 这条消息是不是同伴投来的。
 *
 * 入参刻意收成不透明记录：主进程读的是持久化信封（对产品字段不透明，按原样读），拿不到
 * `ProductConversationMessage` 的静态类型。判据只看字段在不在，不校验内部形状——它的用途是
 * 「要不要把这段文本当用户原话」，宁可对一条半旧的记录判成同伴消息，也不能反过来。
 */
export function isPeerOriginMessage(message: { peerOrigin?: unknown }): boolean {
  return !!message.peerOrigin
}
