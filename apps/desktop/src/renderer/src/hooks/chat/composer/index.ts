// 宿主装配层 composer hooks（构建 ChatComposerControl 的草稿/队列/提交/选项 wiring，深耦合 chatStore + IPC，留宿主）。
export { useChatComposerDraftState } from './useChatComposerDraftState'
export { useChatComposerOptions } from './useChatComposerOptions'
export { useChatComposerSubmission } from './useChatComposerSubmission'
export {
  useComposerAddMenuViewModel,
  type UseComposerAddMenuViewModelOptions,
  type UseComposerAddMenuViewModelResult,
} from './useComposerAddMenuViewModel'
export { useGoalModePreflight } from './useGoalModePreflight'
export { usePlanModePreflight } from './usePlanModePreflight'
export { useQueuedComposerDrafts } from './useQueuedComposerDrafts'

// pass-5：输入框零件 hooks 已入 @velaros-ai/ui/conversation/composer；此处透明再导出，保持既有
// `@hooks/chat/composer` 消费点不破。（useChatMicrophoneSettingsAction 已被 ConversationComposerPort 取代。）
export {
  buildChatInputComposerAddMenuProps,
  type ChatInputComposerAddMenuBridgeInput,
  useChatInputDraftActions,
  useChatInputFileAttachments,
  useChatInputInsertDraftBridge,
  useChatInputPromptFeatureActivationBridge,
  useChatInputVoiceRecognition,
  useComposerAddMenuState,
  type UseComposerAddMenuStateResult,
  useComposerPromptFeatures,
  useComposerSkillSelection,
} from '@velaros-ai/ui/conversation/composer'
