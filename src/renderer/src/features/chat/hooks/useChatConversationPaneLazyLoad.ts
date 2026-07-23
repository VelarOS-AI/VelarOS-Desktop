/**
 * 使用模块级共享缓存和单调代际守卫懒加载聊天会话面板。
 *
 * 依赖树：
 *   useChatConversationPaneLazyLoad
 *   └─ useMonotonicAsyncRequest (`@hooks/generic`)
 */
import { useEffect, useState } from 'react'

import { isFunction } from '@velaros/core'
import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

import type { ChatConversationPane } from '@components/chat/conversation/layout/ChatConversationPane'
import { useMonotonicAsyncRequest } from '@hooks/generic'
import { resolveChatConversationPanePreloadTiming } from '@utils/chat/chatConversationPaneLazyLoad.utils'

type ChatConversationPaneComponent = typeof ChatConversationPane

let loadedChatConversationPane: Nullable<ChatConversationPaneComponent> = null
let chatConversationPanePreload: Nullable<Promise<ChatConversationPaneComponent>> = null
const StartupIntroSelector = '.appStartupIntro'

function preloadChatConversationPane(): Promise<ChatConversationPaneComponent> {
  if (loadedChatConversationPane) return Promise.resolve(loadedChatConversationPane)

  chatConversationPanePreload ??= import('@components/chat/conversation/layout/ChatConversationPane').then(
    (module) => {
      loadedChatConversationPane = module.ChatConversationPane
      globalThis.performance?.mark('velaros:chat-conversation-pane:module-loaded')
      return module.ChatConversationPane
    }
  )

  return chatConversationPanePreload
}

export function scheduleChatConversationPanePreload(): () => void {
  if (loadedChatConversationPane || chatConversationPanePreload) return () => {}

  const timing = resolveChatConversationPanePreloadTiming()
  const runtime = globalThis as typeof globalThis & {
    cancelIdleCallback?: (handle: number) => void
    requestIdleCallback?: (
      callback: () => void,
      options?: { timeout?: number }
    ) => number
  }

  let cancelled = false
  const timers = new TimerScope({ name: 'scheduleChatConversationPanePreload' })
  let animationFrameLease: Nullable<TimerLease> = null
  let delayLease: Nullable<TimerLease> = null
  let idleCleanup: () => void = () => {}

  const scheduleIdlePreload = (): void => {
    if (cancelled || loadedChatConversationPane || chatConversationPanePreload) return

    if (runtime.requestIdleCallback && runtime.cancelIdleCallback) {
      const handle = runtime.requestIdleCallback(() => {
        void preloadChatConversationPane()
      }, { timeout: timing.idleTimeoutMs })

      idleCleanup = () => runtime.cancelIdleCallback?.(handle)
      return
    }

    delayLease = timers.after(timing.fallbackDelayMs, () => {
      void preloadChatConversationPane()
    })
  }

  const scheduleAfterStableWindow = (): void => {
    if (cancelled || loadedChatConversationPane || chatConversationPanePreload) return

    delayLease = timers.after(timing.postStartupStableDelayMs, scheduleIdlePreload)
  }

  const scheduleAfterStartupIntro = (): void => {
    animationFrameLease = null

    if (cancelled) return

    if (!timing.waitForStartupIntro || !document.querySelector(StartupIntroSelector)) {
      scheduleAfterStableWindow()
      return
    }

    animationFrameLease = timers.nextFrame(scheduleAfterStartupIntro)
  }

  if (isFunction(globalThis.requestAnimationFrame)) {
    animationFrameLease = timers.nextFrame(scheduleAfterStartupIntro)
  } else {
    scheduleIdlePreload()
  }

  return () => {
    cancelled = true
    idleCleanup()
    animationFrameLease?.cancel()
    delayLease?.cancel()
    timers.dispose()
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
    if (!enabled || ChatConversationPaneComponent) return

    const generation = start()
    void preloadChatConversationPane()
      .then((component) => {
        if (!isActive(generation)) return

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
