/**
 * Browser chrome beside chat — delegates:
 *   useSessionTransitionReady (RAF readiness)
 *   useBrowserTopBarControlsHost (header portal anchor)
 *   useBrowserLayoutActiveCallbackBridge (parent layout callback + unmount cleanup)
 */

import { useEffect, useState } from 'react'

import { BROWSER_TOPBAR_CONTROLS_ID } from '@components/chat/browser/chrome/browserTopBar'
import { useMemoizedFn } from '@hooks/generic'

import { useBrowserLayoutActiveCallbackBridge } from './useBrowserLayoutActiveCallbackBridge'
import { useBrowserTopBarControlsHost } from './useBrowserTopBarControlsHost'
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
  const browserTopBarControlsHost = useBrowserTopBarControlsHost(BROWSER_TOPBAR_CONTROLS_ID)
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
    browserTopBarControlsHost,
    closeBrowserChatPopout,
    openBrowserChatPopout,
    showSessionTransition,
  }
}
