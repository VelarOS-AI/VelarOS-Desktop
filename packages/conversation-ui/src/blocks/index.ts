/**
 * blocks 原子（pass-1 首批：message tool 视图件）——消息内工具活动 / 提供方制品组 / 模型图片组 /
 * 系统工具安装建议卡 + 工具结果汇总列表。渲染件纯呈现，viewmodel/IPC 走投影 + 宿主容器装配。
 * 后续 pass 收入 bubbles / markdown / actions。
 */
export * from './AssistantProviderArtifactGroup'
export {
  ChatThinkingVisibilityProvider,
  useChatThinkingVisibility,
} from './chatThinkingVisibility'
export {
  type ConversationBlockHooks,
  ConversationBlockHooksProvider,
  type ConversationMessageActionOptions,
  useConversationBlockHooks,
} from './conversationBlockHooks'
export * from './MessageToolActivity'
export * from './SystemToolInstallSuggestionCard'
export * from './ToolModelImageGroup'
export * from './ToolResultSummaryList'
