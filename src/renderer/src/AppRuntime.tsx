/** 应用运行时外层：普通主窗口挂载会话上下文，独立工作台窗口只挂配置上下文。 */
import type { ReactElement } from 'react'
import { useLocation } from 'react-router-dom'
import App from './App'
import { ChatConfigProvider, ChatProvider } from './hooks/chat'
import { isStandaloneWorkbenchRoute } from '@utils/workbench/workbenchRoute.utils'

function AppRuntime(): ReactElement {
  const location = useLocation()
  const standaloneWorkbench = isStandaloneWorkbenchRoute(location.pathname, location.search)

  return (
    <ChatConfigProvider>
      {standaloneWorkbench ? (
        <App />
      ) : (
        <ChatProvider>
          <App />
        </ChatProvider>
      )}
    </ChatConfigProvider>
  )
}

export { AppRuntime }
