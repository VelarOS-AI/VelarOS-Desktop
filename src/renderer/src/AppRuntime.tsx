/** 应用运行时外层：配置上下文与聊天会话上下文。 */
import type { ReactElement } from 'react'

import { ChatConfigProvider, ChatProvider } from './hooks/chat'
import App from './App'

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
