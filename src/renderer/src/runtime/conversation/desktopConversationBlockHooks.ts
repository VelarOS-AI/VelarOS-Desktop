import type { ConversationBlockHooks } from '@velaros-ai/ui/conversation'

import { isDesktopAuxiliaryModelConfigured } from '@shared/model/DesktopModelCatalog'
import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useChatMessageActionViewModel } from '@/hooks/chat/messages/useChatMessageActionViewModel'

import { useScriptLiveOutput } from './scriptLiveOutput'

/**
 * 思考翻译这个辅助任务能不能用：设置里开着、并且数据目录的配置文件给了模型。它同时决定思考块给不给
 * 翻译按钮、要不要自动翻译；包内 ThinkingBlock 经端口读取自动翻译开关。
 */
export function useThinkingTranslationAvailable(): boolean {
  const config = useAppConfig().modelProvider.auxiliaryModels.thinkingTranslation
  return config.enabled && isDesktopAuxiliaryModelConfigured(config)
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
