// 用真实聊天正文和宿主消息动作验证一次点击穿过 Markdown、文件读取和编辑器。
import {
  ConversationBlockHooksProvider,
  ConversationLocalizationProvider,
  MessageBubble,
  emptyConversationBlockHooks,
} from '@velaros-ai/ui/conversation/basic'

import { useChatMessageActionViewModel } from '@/hooks/chat/messages/useChatMessageActionViewModel'

const hooks = {
  ...emptyConversationBlockHooks,
  useMessageActionView: useChatMessageActionViewModel,
}
const message = {
  id: 'source-links',
  role: 'assistant',
  timestamp: 1,
  blocks: [
    {
      type: 'text',
      text: '`UART` [板端 `main.c` 第 54、55 行](/local/main.c#L54) [项目第 12 行](/workspace/main.c#L12) [项目第 54 行](/workspace/main.c#L54)',
    },
  ],
}
export default function SourceLinks({ onOpenProjectPath }) {
  return (
    <ConversationLocalizationProvider
      value={{ locale: 'en-US', t: (key) => key, setLocale: async () => {} }}
    >
      <ConversationBlockHooksProvider value={hooks}>
        <MessageBubble
          sessionId="A"
          message={message}
          projectRoots={[]}
          onOpenProjectPath={onOpenProjectPath}
        />
      </ConversationBlockHooksProvider>
    </ConversationLocalizationProvider>
  )
}
