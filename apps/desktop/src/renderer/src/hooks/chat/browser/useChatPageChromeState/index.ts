/**
 * 聊天旁侧的浏览器外壳，委托：
 *   浏览器布局激活回调桥接和卸载清理。
 */

import { useEffect, useState } from 'react'

import { useMemoizedFn } from '@hooks/generic'

import { useBrowserLayoutActiveCallbackBridge } from './useBrowserLayoutActiveCallbackBridge'

interface UseChatPageChromeStateOptions {
  isBrowserLayoutActive: boolean
  onBrowserLayoutActiveChange?: (active: boolean) => void
}

export interface ChatPageChromeState {
  browserChatPopoutOpen: boolean
  closeBrowserChatPopout: () => void
  openBrowserChatPopout: () => void
}

export function useChatPageChromeState({
  isBrowserLayoutActive,
  onBrowserLayoutActiveChange,
}: UseChatPageChromeStateOptions): ChatPageChromeState {
  const [browserChatPopoutOpen, setBrowserChatPopoutOpen] = useState(false)
  const openBrowserChatPopout = useMemoizedFn(() => {
    setBrowserChatPopoutOpen(true)
  })
  const closeBrowserChatPopout = useMemoizedFn(() => {
    setBrowserChatPopoutOpen(false)
  })

  useBrowserLayoutActiveCallbackBridge(isBrowserLayoutActive, onBrowserLayoutActiveChange)

  // 离开浏览器布局时强制收浮窗：浮窗挂的是浏览器联动聊天，布局没了它会变成一个指向空舞台的孤儿窗。
  useEffect(() => {
    if (!isBrowserLayoutActive) {
      setBrowserChatPopoutOpen(false)
    }
  }, [isBrowserLayoutActive])

  return {
    browserChatPopoutOpen,
    closeBrowserChatPopout,
    openBrowserChatPopout,
  }
}
