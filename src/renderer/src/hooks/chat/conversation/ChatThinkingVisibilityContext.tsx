import { createContext, type ReactElement, type ReactNode, useContext } from 'react'

const ChatThinkingVisibilityContext = createContext(true)

export function ChatThinkingVisibilityProvider({
  children,
  visible,
}: {
  children: ReactNode
  visible: boolean
}): ReactElement {
  return (
    <ChatThinkingVisibilityContext.Provider value={visible}>
      {children}
    </ChatThinkingVisibilityContext.Provider>
  )
}

/** 当前会话的纯展示偏好；缺少 Provider 的独立预览默认展示思考过程。 */
export function useChatThinkingVisibility(): boolean {
  return useContext(ChatThinkingVisibilityContext)
}
