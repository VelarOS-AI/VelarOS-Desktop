/**
 * 使用模块级共享缓存和单调代际守卫懒加载聊天会话面板。
 *
 * 依赖树：
 *   useChatConversationPaneLazyLoad
 *   └─ useMonotonicAsyncRequest (`@hooks/generic`)
 */
import { useEffect, useState } from 'react'

import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

import type { ChatConversationPane } from '@components/chat/conversation/layout/ChatConversationPane'
import { useMonotonicAsyncRequest } from '@hooks/generic'

import { resolveChatConversationPanePreloadTiming } from '@utils/chat/chatConversationPaneLazyLoad.utils'

type ChatConversationPaneComponent = typeof ChatConversationPane

let loadedChatConversationPane: Nullable<ChatConversationPaneComponent> = null
let chatConversationPanePreload: Nullable<Promise<ChatConversationPaneComponent>> = null
const StartupIntroSelector = '.appStartupIntro'
const StartupTimingMarks = new Set<string>()

function markStartupTiming(label: string): void {
  if (!import.meta.env.DEV || StartupTimingMarks.has(label)) return

  StartupTimingMarks.add(label)
  performance.mark(`velaros:${label}`)
}

function preloadChatConversationPane(): Promise<ChatConversationPaneComponent> {
  if (loadedChatConversationPane) return Promise.resolve(loadedChatConversationPane)

  markStartupTiming('chat-conversation-pane-preload:start')
  chatConversationPanePreload ??= import('@components/chat/conversation/layout/ChatConversationPane').then(
    (module) => {
      markStartupTiming('chat-conversation-pane-preload:done')
      loadedChatConversationPane = module.ChatConversationPane
      return module.ChatConversationPane
    }
  )

  return chatConversationPanePreload
}

export function scheduleChatConversationPanePreload(): () => void {
  if (loadedChatConversationPane || chatConversationPanePreload) return () => {}

  markStartupTiming('chat-conversation-pane-schedule:start')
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
        markStartupTiming('chat-conversation-pane-idle-fired')
        void preloadChatConversationPane()
      }, { timeout: timing.idleTimeoutMs })

      idleCleanup = () => runtime.cancelIdleCallback?.(handle)
      return
    }

    delayLease = timers.after(timing.fallbackDelayMs, () => {
      markStartupTiming('chat-conversation-pane-fallback-fired')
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
      markStartupTiming('chat-conversation-pane-stable-window')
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

    markStartupTiming('chat-conversation-pane-hook:start')
    const generation = start()
    void preloadChatConversationPane()
      .then((component) => {
        if (!isActive(generation)) return

        markStartupTiming('chat-conversation-pane-hook:ready')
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
