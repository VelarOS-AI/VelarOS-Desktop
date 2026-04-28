import React from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import '@shared/extensions'
import App from './App'
import { AppConfigProvider } from './hooks/app/AppConfigProvider'
import { ChatProvider } from './hooks/chat'
import { ChatConfigProvider } from './hooks/chat'
import { I18nProvider } from './i18n'
import { installRuntimeInspectionBuffer } from './utils/runtimeInspectionBuffer'
import './index.css'

Log.configure({
  appName: 'VelarOS Desktop',
  serviceName: 'renderer',
  environment: import.meta.env.DEV ? 'development' : 'production',
  platform: 'electron-renderer',
})

installRuntimeInspectionBuffer()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <HashRouter>
    <AppConfigProvider>
      <I18nProvider>
        <ChatConfigProvider>
          <ChatProvider>
            <App />
          </ChatProvider>
        </ChatConfigProvider>
      </I18nProvider>
    </AppConfigProvider>
  </HashRouter>
)
