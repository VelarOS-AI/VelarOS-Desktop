import { useEffect, useState, type ReactElement, type ReactNode, type RefObject } from 'react'
import type { ChatConversationState } from '@/components/chat/conversation/layout/ChatConversationPane'
import { ChatConversationSkeleton } from '@/components/chat/conversation/cards/ChatConversationSkeleton'
import { ChatLandingPane } from '@/components/chat/panes/ChatLandingPane'
import chatWindowStyles from '@/styles/components/chat/ChatWindow.module.css'
import { StyleUtils } from '@/utils/style/style.utils'

type ChatConversationSurfaceVariant = 'default' | 'side'

interface ChatConversationSurfaceProps {
  composer: ReactNode
  conversation: ChatConversationState
  isLanding: boolean
  scrollRef: RefObject<HTMLDivElement | null>
  sessionId: string
  workspaceVersion: number
  variant?: ChatConversationSurfaceVariant
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onResolveConfirmation?: (approved: boolean, rejectionMessage?: string | null) => void
  onSubmitInput?: (answer: string) => void | Promise<void>
  onRewindToMessage?: (messageId: string) => Promise<void>
}

type ChatConversationPaneModule = typeof import('@/components/chat/conversation/layout/ChatConversationPane')
type ChatConversationPaneComponent = ChatConversationPaneModule['ChatConversationPane']

let loadedChatConversationPane: ChatConversationPaneComponent | null = null
let chatConversationPanePreload: Promise<ChatConversationPaneComponent> | null = null

function preloadChatConversationPane(): Promise<ChatConversationPaneComponent> {
  if (loadedChatConversationPane) {
    return Promise.resolve(loadedChatConversationPane)
  }

  chatConversationPanePreload ??= import('@/components/chat/conversation/layout/ChatConversationPane').then(
    (module) => {
      loadedChatConversationPane = module.ChatConversationPane

      return module.ChatConversationPane
    }
  )

  return chatConversationPanePreload
}

void preloadChatConversationPane()

function ChatConversationFallback({
  composer,
  variant = 'default',
}: {
  composer?: ReactNode
  variant?: ChatConversationSurfaceVariant
}): ReactElement {
  if (!composer) {
    return <ChatConversationSkeleton variant={variant} />
  }

  const isSide = variant === 'side'

  return (
    <section
      className={StyleUtils.cx(
        chatWindowStyles.chatPane,
        isSide && chatWindowStyles.chatPaneSide
      )}
      aria-busy="true"
    >
      <div className={chatWindowStyles.messageList}>
        <div
          className={StyleUtils.cx(
            chatWindowStyles.messageListInner,
            isSide && chatWindowStyles.messageListInnerSide
          )}
        />
      </div>
      <div className={chatWindowStyles.inputDock}>
        <div
          className={StyleUtils.cx(
            chatWindowStyles.inputDockInner,
            isSide && chatWindowStyles.inputDockInnerSide
          )}
        >
          {composer}
        </div>
      </div>
    </section>
  )
}

export function ChatConversationSurface({
  composer,
  conversation,
  isLanding,
  scrollRef,
  sessionId,
  workspaceVersion,
  variant = 'default',
  onOpenBrowserLink,
  onResolveConfirmation,
  onSubmitInput,
  onRewindToMessage,
}: ChatConversationSurfaceProps): ReactElement {
  const [ChatConversationPaneComponent, setChatConversationPaneComponent] =
    useState<ChatConversationPaneComponent | null>(() => loadedChatConversationPane)

  useEffect(() => {
    if (ChatConversationPaneComponent) {
      return
    }

    let isMounted = true

    void preloadChatConversationPane().then((component) => {
      if (isMounted) {
        setChatConversationPaneComponent(() => component)
      }
    })

    return () => {
      isMounted = false
    }
  }, [ChatConversationPaneComponent])

  if (isLanding) {
    return (
      <ChatLandingPane
        sessionId={sessionId}
        workspaceVersion={workspaceVersion}
        composer={composer}
        variant={variant}
      />
    )
  }

  return ChatConversationPaneComponent ? (
    <ChatConversationPaneComponent
      conversation={conversation}
      composer={composer}
      scrollRef={scrollRef}
      variant={variant}
      onOpenBrowserLink={onOpenBrowserLink}
      onResolveConfirmation={onResolveConfirmation}
      onSubmitInput={onSubmitInput}
      onRewindToMessage={onRewindToMessage}
    />
  ) : (
    <ChatConversationFallback composer={composer} variant={variant} />
  )
}
