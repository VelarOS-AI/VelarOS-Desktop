import type { ConversationBlockHooks } from '@velaros-ai/ui/conversation'

import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useChatMessageActionViewModel } from '@/hooks/chat/messages/useChatMessageActionViewModel'

import { useScriptLiveOutput } from './scriptLiveOutput'

/** 思考翻译随设置开关响应，模型缺省跟随当前聊天。 */
export function useThinkingTranslationAvailable(): boolean {
  const assistant = useAppConfig().modelProvider.auxiliaryModel
  return !!assistant?.enabled && assistant.thinkingTranslation
}

/**
 * desktop 侧的会话 blocks hook 注入面：把宿主专属、按消息派生的 message-action viewmodel（触达
 * rendererIpc 的 open/reveal 路径 + 工作区路径格式化）以 hook 形式注入进包内渲染件。
 * 在 `I18nProvider` 处经 `ConversationBlockHooksProvider` 注入；`useChatMessageActionViewModel` 的
 * 返回结构可赋值给 `MessageActionView` 投影（ConversationActionItem 单源），零转换直署。
 */
export const desktopConversationBlockHooks: ConversationBlockHooks = {
  useMessageActionView: useChatMessageActionViewModel,
  useAutoTranslateThinkingEnabled: useThinkingTranslationAvailable,
  useScriptLiveOutput,
}
