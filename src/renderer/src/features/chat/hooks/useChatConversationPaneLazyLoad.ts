/**
 * Lazy-load `ChatConversationPane` with shared module-level cache + monotonic generation guards.
 *
 * Dependency tree:
 *   useChatConversationPaneLazyLoad
 *   └─ useMonotonicAsyncRequest (`@hooks/generic`)
 */
import { useEffect, useState } from 'react'

import { useMonotonicAsyncRequest } from '@hooks/generic'

type ChatConversationPaneModule = typeof import('@components/chat/conversation/layout/ChatConversationPane')
type ChatConversationPaneComponent = ChatConversationPaneModule['ChatConversationPane']

let loadedChatConversationPane: ChatConversationPaneComponent | null = null
let chatConversationPanePreload: Promise<ChatConversationPaneComponent> | null = null

function preloadChatConversationPane(): Promise<ChatConversationPaneComponent> {
  if (loadedChatConversationPane) {
    return Promise.resolve(loadedChatConversationPane)
  }

  chatConversationPanePreload ??= import('@components/chat/conversation/layout/ChatConversationPane').then(
    (module) => {
      loadedChatConversationPane = module.ChatConversationPane
      return module.ChatConversationPane
    }
  )

  return chatConversationPanePreload
}

void preloadChatConversationPane()

export function useChatConversationPaneLazyLoad(): ChatConversationPaneComponent | null {
  const [ChatConversationPaneComponent, setChatConversationPaneComponent] =
    useState<ChatConversationPaneComponent | null>(() => loadedChatConversationPane)

  const {
    abandonInFlightRequests,
    completeIfActive,
    isActive,
    start,
  } = useMonotonicAsyncRequest()

  useEffect(() => {
    if (ChatConversationPaneComponent) {
      return
    }

    const generation = start()
    void preloadChatConversationPane()
      .then((component) => {
        if (!isActive(generation)) {
          return
        }

        setChatConversationPaneComponent(() => component)
      })
      .finally(() => {
        completeIfActive(generation)
      })

    return (): void => {
      abandonInFlightRequests()
    }
  }, [
    ChatConversationPaneComponent,
    abandonInFlightRequests,
    completeIfActive,
    isActive,
    start,
  ])

  return ChatConversationPaneComponent
}
