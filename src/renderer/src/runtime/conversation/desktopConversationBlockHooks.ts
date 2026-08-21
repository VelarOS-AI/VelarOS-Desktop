import type { ConversationBlockHooks } from '@velaros-ai/ui/conversation'

import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatMessageActionViewModel } from '@hooks/chat/messages/useChatMessageActionViewModel'

/**
 * 思考块自动翻译开关注入 hook；包内 ThinkingBlock 经端口读取。
 *
 * 权威 = 辅助任务表那一格 `enabled`（与设置页那颗开关、与主进程解析辅助模型时读的是同一处）。
 */
function useAutoTranslateThinkingEnabled(): boolean {
  return useAppConfig().modelProvider.auxiliaryModels.thinkingTranslation.enabled
}

/**
 * desktop 侧的会话 blocks hook 注入面：把宿主专属、按消息派生的 message-action viewmodel（触达
 * rendererIpc 的 open/reveal 路径 + 工作区路径格式化）以 hook 形式注入进包内渲染件。
 * 在 `I18nProvider` 处经 `ConversationBlockHooksProvider` 注入；`useChatMessageActionViewModel` 的
 * 返回结构可赋值给 `MessageActionView` 投影（ConversationActionItem 单源），零转换直署。
 */
export const desktopConversationBlockHooks: ConversationBlockHooks = {
  useMessageActionView: useChatMessageActionViewModel,
  useAutoTranslateThinkingEnabled,
}
