/**
 * 聊天路由入口：组合聊天页表面钩子和三块展示表面。
 *
 * 阅读流向：先看聊天页表面钩子，再看分组字段：
 * 浏览器、组合器、会话区、会话、执行和调试。
 */
import type { ReactElement } from 'react'

import { BrowserElementPickerButton } from '@components/chat/browser/chrome/BrowserElementPickerButton'
import { useChatPageSurface } from '@/features/chat/hooks/useChatPageSurface'
import { ChatBrowserWindowSurface } from '@/features/chat/surfaces/ChatBrowserWindowSurface'
import { ChatDebugPaneSurface } from '@/features/chat/surfaces/ChatDebugPaneSurface'
import { ChatSessionPaneSurface } from '@/features/chat/surfaces/ChatSessionPaneSurface'

interface ChatPageProps {
  conversationRefreshKey: number
  onOpenSettingsLocation?: (tab: 'system' | 'model' | 'tools', focus: 'provider') => void
  onBrowserLayoutActiveChange?: (active: boolean) => void
  debugOpen?: boolean
  onDebugOpenChange?: (open: boolean) => void
}

function ChatPage({
  conversationRefreshKey,
  onOpenSettingsLocation,
  onBrowserLayoutActiveChange,
  debugOpen = false,
  onDebugOpenChange,
}: ChatPageProps): ReactElement {
  const { browser, composer, conversation, session, execution, debug } = useChatPageSurface({
    onOpenSettingsLocation,
    onBrowserLayoutActiveChange,
    debugOpen,
    onDebugOpenChange,
  })
  const { workspace: browserWorkspace, chrome: chromeState } = browser
  const { isBrowserLayoutActive } = browserWorkspace
  const browserElementPicker = isBrowserLayoutActive ? (
    <BrowserElementPickerButton
      stage={browserWorkspace.stage}
      disabled={execution.isWorkspaceMutating}
      onPicked={composer.addBrowserElementSelection}
    />
  ) : null
  const composerControl = {
    ...composer.control,
    bottomSlot: (
      <>
        {composer.control.bottomSlot}
        {browserElementPicker}
      </>
    ),
  }

  const chatPaneVariant = isBrowserLayoutActive ? 'side' : 'default'
  const chatPane = (
    <ChatSessionPaneSurface
      capabilities={{ composer, execution }}
      composerControl={composerControl}
      composerDensity={chromeState.browserChatPopoutOpen ? 'compact' : 'default'}
      conversation={conversation.conversationState}
      conversationRefreshKey={conversationRefreshKey}
      isLanding={conversation.isLanding}
      scrollRef={conversation.scrollRef}
      sessionId={session.id}
      workspaceVersion={session.workspaceVersion}
      variant={chatPaneVariant}
      onOpenBrowserLink={browserWorkspace.openBrowserLink}
    />
  )
  const debugPane = optionalWhenLazy(debug.open, () => (
    <ChatDebugPaneSurface
      sessionId={session.id}
      open={debug.open}
      onOpenChange={debug.onOpenChange}
      turnContexts={session.turnContexts}
      lastContextUsageEstimate={session.runtime.lastContextUsageEstimate}
      contextView={session.contextView}
      contextViews={session.contextViewStore.views}
      onRestoreContextView={execution.restoreContextView}
    />
  ))

  return (
    <ChatBrowserWindowSurface
      browserSurface={browserWorkspace}
      chatPane={chatPane}
      chromeState={chromeState}
      debugPane={debugPane}
      isWorkspaceMutating={execution.isWorkspaceMutating}
    />
  )
}

export default ChatPage
