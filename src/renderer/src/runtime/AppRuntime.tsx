/** 应用运行时外层：配置上下文与聊天会话上下文。 */
import type { ReactElement } from 'react'

import App from '../App'
import { ChatConfigProvider } from '../hooks/chat/config/useChatConfig'

/** 懒加载使用 */
function AppRuntime(): ReactElement {
  return (
    <ChatConfigProvider>
      <App />
    </ChatConfigProvider>
  )
}

export { AppRuntime }
