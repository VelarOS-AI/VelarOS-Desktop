/**
 * Lazy-load `ChatConversationPane` with shared module-level cache + monotonic generation guards.
 *
 * Dependency tree:
 *   useChatConversationPaneLazyLoad
 *   └─ useMonotonicAsyncRequest (`@hooks/generic`)
 */
import { useEffect, useState } from 'react'

import type { ChatConversationPane } from '@components/chat/conversation/layout/ChatConversationPane'
import { useMonotonicAsyncRequest } from '@hooks/generic'

type ChatConversationPaneComponent = typeof ChatConversationPane

let loadedChatConversationPane: Nullable<ChatConversationPaneComponent> = null
let chatConversationPanePreload: Nullable<Promise<ChatConversationPaneComponent>> = null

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

export function useChatConversationPaneLazyLoad(): Nullable<ChatConversationPaneComponent> {
  const [ChatConversationPaneComponent, setChatConversationPaneComponent] =
    useState<Nullable<ChatConversationPaneComponent>>(() => loadedChatConversationPane)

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
