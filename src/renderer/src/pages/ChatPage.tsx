/**
 * Chat route entry: composes `useChatPageSurface` and three presentational surfaces.
 *
 * 中文：聊天页路由入口组合 surface hook 与会话区/浏览器/调试三块展示壳。
 *
 * Read flow: `useChatPageSurface` (see hook header for hook tree) → grouped fields
 * `browser` / `composer` / `conversation` / `session` / `execution` / `debug`.
 */
import type { ReactElement } from 'react'

import { useChatPageSurface } from '@/features/chat/hooks/useChatPageSurface'
import { ChatBrowserWindowSurface } from '@/features/chat/surfaces/ChatBrowserWindowSurface'
import { ChatDebugPaneSurface } from '@/features/chat/surfaces/ChatDebugPaneSurface'
import { ChatSessionPaneSurface } from '@/features/chat/surfaces/ChatSessionPaneSurface'

interface ChatPageProps {
  onOpenSettingsLocation?: (tab: 'system' | 'model' | 'tools', focus: 'provider') => void
  onBrowserLayoutActiveChange?: (active: boolean) => void
  debugOpen?: boolean
  onDebugOpenChange?: (open: boolean) => void
}

function ChatPage({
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

  const chatPaneVariant = isBrowserLayoutActive ? 'side' : 'default'
  const chatPane = (
    <ChatSessionPaneSurface
      composerControl={composer.control}
      composerDensity={chromeState.browserChatPopoutOpen ? 'compact' : 'default'}
      conversation={conversation.conversationState}
      isLanding={conversation.isLanding}
      scrollRef={conversation.scrollRef}
      sessionId={session.id}
      workspaceVersion={session.workspaceVersion}
      variant={chatPaneVariant}
      onOpenBrowserLink={browserWorkspace.openBrowserLink}
      onResolveConfirmation={(approved, rejectionMessage, options) => {
        void execution.resolveConfirmation(approved, rejectionMessage, options)
      }}
      onSubmitInput={composer.submitAwaitingInput}
      onRewindToMessage={async (messageId) => {
        const rewoundMessage = await execution.rewindToMessage(messageId)
        await composer.restoreMessageToInput(rewoundMessage)
      }}
      onTranslateThinkingBlock={execution.translateThinkingBlock}
      onDismissStickyDockItem={execution.dismissStickyDockItem}
    />
  )
  const debugPane = debug.open ? (
    <ChatDebugPaneSurface
      sessionId={session.id}
      open={debug.open}
      onOpenChange={debug.onOpenChange}
      turnContexts={session.turnContexts}
      contextView={session.contextView}
      contextViews={session.contextViewStore.views}
      onRestoreContextView={execution.restoreContextView}
    />
  ) : undefined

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
