import React, { useEffect, useState } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import {
  AppShell,
  ChatContextUsageIndicator,
  Sidebar,
  TopBar,
  WorkspaceSessionControl,
} from '@/components'
import { DefaultPagePath, type PageId } from '@/config/pages.config'
import { GlobalMessageProvider } from './contexts/GlobalMessageContext'
import { useSearchParamValues } from './hooks/app/useSearchParamValues'
import { useRendererPreferences } from './hooks/app/AppConfigProvider'
import { useChat } from './hooks/chat'
import { useLayout } from './hooks/app/useLayout'
import { ChatPage, SettingsPage, type SettingsFocusTarget, type SettingsTab } from './pages'
import { getPageIdFromPath, getPagePath } from '@/utils/layout.utils'

const settingsSearchParamKeys = ['tab', 'focus', 'request'] as const

function isSettingsTab(value: string | null): value is SettingsTab {
  return (
    value === 'system' ||
    value === 'permissions' ||
    value === 'model' ||
    value === 'memory' ||
    value === 'tools'
  )
}

function isSettingsFocusTarget(value: string | null): value is SettingsFocusTarget {
  return value === 'provider'
}

const App = (): React.ReactElement => {
  const { debugFeaturesEnabled } = useRendererPreferences()
  const [debugDrawerOpen, setDebugDrawerOpen] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  const { sidebarCollapsed, toggleSidebar } = useLayout()
  const { clearMessages, messages, currentSession, conversationVersion, isStreaming } = useChat()
  const page = getPageIdFromPath(location.pathname)
  const {
    tab: requestedTabParam,
    focus: requestedFocusParam,
    request: requestedKeyParam,
  } = useSearchParamValues(settingsSearchParamKeys)
  const requestedTab = isSettingsTab(requestedTabParam) ? requestedTabParam : undefined
  const requestedFocus = isSettingsFocusTarget(requestedFocusParam)
    ? requestedFocusParam
    : undefined
  const requestedKeyValue = requestedKeyParam ? Number(requestedKeyParam) : Number.NaN
  const requestedKey = Number.isFinite(requestedKeyValue) ? requestedKeyValue : undefined

  useEffect(() => {
    if (!debugFeaturesEnabled && debugDrawerOpen) {
      setDebugDrawerOpen(false)
    }
  }, [debugDrawerOpen, debugFeaturesEnabled])

  const openSettingsLocation = (tab: SettingsTab, focus: SettingsFocusTarget): void => {
    const searchParams = new URLSearchParams({
      tab,
      focus,
      request: String(Date.now()),
    })
    navigate({
      pathname: getPagePath('settings'),
      search: searchParams.toString(),
    })
  }

  const navigateToPage = (nextPage: PageId): void => {
    navigate(getPagePath(nextPage))
  }

  return (
    <GlobalMessageProvider>
      <AppShell
        sidebarCollapsed={sidebarCollapsed}
        sidebar={
          <Sidebar
            control={{
              activePageId: page,
              onNavigate: navigateToPage,
              collapsed: sidebarCollapsed,
              onToggleSidebar: toggleSidebar,
            }}
          />
        }
        header={
          <TopBar
            meta={{
              contextControl:
                page === 'chat' && messages.length ? (
                  <>
                    <WorkspaceSessionControl
                      sessionId={currentSession.id}
                      refreshKey={currentSession.workspaceVersion}
                    />
                    <ChatContextUsageIndicator />
                  </>
                ) : undefined,
            }}
            actions={{
              onClearChat: page === 'chat' && messages.length ? clearMessages : undefined,
              isClearDisabled: isStreaming,
              debug:
                debugFeaturesEnabled && page === 'chat'
                  ? {
                      open: debugDrawerOpen,
                      onToggle: () => setDebugDrawerOpen((value) => !value),
                    }
                  : undefined,
            }}
          />
        }
      >
        <Routes>
          <Route path="/" element={<Navigate to={DefaultPagePath} replace />} />
          <Route
            path={getPagePath('chat')}
            element={
              <ChatPage
                key={conversationVersion}
                debug={{
                  open: debugFeaturesEnabled && debugDrawerOpen,
                  onOpenChange: setDebugDrawerOpen,
                }}
                onOpenSettingsLocation={openSettingsLocation}
              />
            }
          />
          <Route
            path={getPagePath('settings')}
            element={
              <SettingsPage
                requestedTab={requestedTab}
                requestedFocus={requestedFocus}
                requestedKey={requestedKey}
              />
            }
          />
          <Route path="*" element={<Navigate to={DefaultPagePath} replace />} />
        </Routes>
      </AppShell>
    </GlobalMessageProvider>
  )
}

export default App
