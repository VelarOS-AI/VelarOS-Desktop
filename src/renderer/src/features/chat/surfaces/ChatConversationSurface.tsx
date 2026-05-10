import { useEffect, useMemo, useState, type ReactElement, type ReactNode, type RefObject } from 'react'
import type { ChatConversationState } from '@/components/chat/conversation/layout/ChatConversationPane'
import { ChatConversationSkeleton } from '@/components/chat/conversation/cards/ChatConversationSkeleton'
import { ChatLandingPane } from '@/components/chat/panes/ChatLandingPane'
import { loadSessionSkeletonCache } from '@/hooks/chat/state/session/chatSkeletonCache'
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
  sessionId,
  variant = 'default',
}: {
  composer?: ReactNode
  sessionId: string
  variant?: ChatConversationSurfaceVariant
}): ReactElement {
  // 同步读取骨架缓存（localStorage 读取 < 1ms，不阻塞渲染）
  // useMemo 保证同一 sessionId 只读一次，切 session 时自动更新
  const skeletonEntry = useMemo(() => loadSessionSkeletonCache(sessionId), [sessionId])

  return (
    <ChatConversationSkeleton
      variant={variant}
      skeletonEntry={skeletonEntry}
      composer={composer as ReactElement | null}
    />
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
    <ChatConversationFallback composer={composer} sessionId={sessionId} variant={variant} />
  )
}
