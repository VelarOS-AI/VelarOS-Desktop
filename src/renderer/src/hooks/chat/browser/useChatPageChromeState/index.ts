/**
 * 聊天旁侧的浏览器外壳，委托：
 *   会话过渡就绪检测。
 *   浏览器布局激活回调桥接和卸载清理。
 */

import { useEffect, useState } from 'react'

import { useMemoizedFn } from '@hooks/generic'

import { useBrowserLayoutActiveCallbackBridge } from './useBrowserLayoutActiveCallbackBridge'
import { useSessionTransitionReady } from './useSessionTransitionReady'

interface UseChatPageChromeStateOptions {
  isBrowserLayoutActive: boolean
  onBrowserLayoutActiveChange?: (active: boolean) => void
}

export function useChatPageChromeState({
  isBrowserLayoutActive,
  onBrowserLayoutActiveChange,
}: UseChatPageChromeStateOptions) {
  const showSessionTransition = useSessionTransitionReady()
  const [browserChatPopoutOpen, setBrowserChatPopoutOpen] = useState(false)
  const openBrowserChatPopout = useMemoizedFn(() => {
    setBrowserChatPopoutOpen(true)
  })
  const closeBrowserChatPopout = useMemoizedFn(() => {
    setBrowserChatPopoutOpen(false)
  })

  useBrowserLayoutActiveCallbackBridge(isBrowserLayoutActive, onBrowserLayoutActiveChange)

  useEffect(() => {
    if (!isBrowserLayoutActive) {
      setBrowserChatPopoutOpen(false)
    }
  }, [isBrowserLayoutActive])

  return {
    browserChatPopoutOpen,
    closeBrowserChatPopout,
    openBrowserChatPopout,
    showSessionTransition,
  }
}
