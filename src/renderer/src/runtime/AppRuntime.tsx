/** 应用运行时外层：配置上下文与聊天会话上下文。 */
import type { ReactElement } from 'react'

import App from '../App'
import { ChatConfigProvider, ChatProvider } from '../hooks/chat'

/** 懒加载使用 */
function AppRuntime(): ReactElement {
  return (
    <ChatConfigProvider>
      <ChatProvider>
        <App />
      </ChatProvider>
    </ChatConfigProvider>
  )
}

export { AppRuntime }
