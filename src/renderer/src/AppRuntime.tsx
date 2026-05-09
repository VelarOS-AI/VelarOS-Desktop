import type { ReactElement } from 'react'
import App from './App'
import { ChatConfigProvider, ChatProvider } from './hooks/chat'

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
