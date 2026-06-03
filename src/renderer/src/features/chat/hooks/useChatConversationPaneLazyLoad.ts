/**
 * 使用模块级共享缓存和单调代际守卫懒加载聊天会话面板。
 *
 * 依赖树：
 *   useChatConversationPaneLazyLoad
 *   └─ useMonotonicAsyncRequest (`@hooks/generic`)
 */
import { useEffect, useState } from 'react'

import type { ChatConversationPane } from '@components/chat/conversation/layout/ChatConversationPane'
import { useMonotonicAsyncRequest } from '@hooks/generic'

type ChatConversationPaneComponent = typeof ChatConversationPane

let loadedChatConversationPane: Nullable<ChatConversationPaneComponent> = null
let chatConversationPanePreload: Nullable<Promise<ChatConversationPaneComponent>> = null
const ChatConversationPanePreloadDelayMs = 120
const ChatConversationPanePreloadIdleTimeoutMs = 1500
const StartupIntroSelector = '.appStartupIntro'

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

export function scheduleChatConversationPanePreload(): () => void {
  if (loadedChatConversationPane || chatConversationPanePreload) {
    return () => {}
  }

  const runtime = globalThis as typeof globalThis & {
    cancelIdleCallback?: (handle: number) => void
    requestIdleCallback?: (
      callback: () => void,
      options?: { timeout?: number }
    ) => number
  }

  let cancelled = false
  let animationFrameHandle: Nullable<number> = null
  let delayHandle: Nullable<ReturnType<typeof setTimeout>> = null
  let idleCleanup: () => void = () => {}

  const scheduleIdlePreload = (): void => {
    if (cancelled || loadedChatConversationPane || chatConversationPanePreload) {
      return
    }

    if (runtime.requestIdleCallback && runtime.cancelIdleCallback) {
      const handle = runtime.requestIdleCallback(() => {
        void preloadChatConversationPane()
      }, { timeout: ChatConversationPanePreloadIdleTimeoutMs })

      idleCleanup = () => runtime.cancelIdleCallback?.(handle)
      return
    }

    delayHandle = setTimeout(() => {
      void preloadChatConversationPane()
    }, ChatConversationPanePreloadDelayMs)
  }

  const scheduleAfterStartupIntro = (): void => {
    animationFrameHandle = null

    if (cancelled) {
      return
    }

    if (typeof document === 'undefined' || !document.querySelector(StartupIntroSelector)) {
      scheduleIdlePreload()
      return
    }

    animationFrameHandle = requestAnimationFrame(scheduleAfterStartupIntro)
  }

  if (typeof requestAnimationFrame === 'function') {
    animationFrameHandle = requestAnimationFrame(scheduleAfterStartupIntro)
  } else {
    scheduleIdlePreload()
  }

  return () => {
    cancelled = true
    idleCleanup()

    if (animationFrameHandle !== null) {
      cancelAnimationFrame(animationFrameHandle)
    }

    if (delayHandle !== null) {
      clearTimeout(delayHandle)
    }
  }
}

export function useChatConversationPaneLazyLoad(
  enabled = true
): Nullable<ChatConversationPaneComponent> {
  const [ChatConversationPaneComponent, setChatConversationPaneComponent] =
    useState<Nullable<ChatConversationPaneComponent>>(() => loadedChatConversationPane)

  const {
    abandonInFlightRequests,
    completeIfActive,
    isActive,
    start,
  } = useMonotonicAsyncRequest()

  useEffect(() => {
    if (!enabled || ChatConversationPaneComponent) {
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
    enabled,
    isActive,
    start,
  ])

  return ChatConversationPaneComponent
}
