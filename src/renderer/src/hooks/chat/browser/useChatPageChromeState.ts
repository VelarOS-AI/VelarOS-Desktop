import { useEffect, useState } from 'react'
import { BROWSER_TOPBAR_CONTROLS_ID } from '@/components/chat/browser/chrome/browserTopBar'

interface UseChatPageChromeStateOptions {
  isBrowserLayoutActive: boolean
  onBrowserLayoutActiveChange?: (active: boolean) => void
}

export function useChatPageChromeState({
  isBrowserLayoutActive,
  onBrowserLayoutActiveChange,
}: UseChatPageChromeStateOptions) {
  const [showSessionTransition, setShowSessionTransition] = useState(false)
  const [browserTopBarControlsHost, setBrowserTopBarControlsHost] =
    useState<HTMLElement | null>(null)
  const [browserChatPopoutOpen, setBrowserChatPopoutOpen] = useState(false)

  useEffect(() => {
    let raf1 = 0
    let raf2 = 0

    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setShowSessionTransition(true)
      })
    })

    return () => {
      window.cancelAnimationFrame(raf1)
      window.cancelAnimationFrame(raf2)
    }
  }, [])

  useEffect(() => {
    setBrowserTopBarControlsHost(document.getElementById(BROWSER_TOPBAR_CONTROLS_ID))
  }, [])

  useEffect(() => {
    onBrowserLayoutActiveChange?.(isBrowserLayoutActive)

    return () => {
      onBrowserLayoutActiveChange?.(false)
    }
  }, [isBrowserLayoutActive, onBrowserLayoutActiveChange])

  useEffect(() => {
    if (!isBrowserLayoutActive) {
      setBrowserChatPopoutOpen(false)
    }
  }, [isBrowserLayoutActive])

  return {
    browserChatPopoutOpen,
    browserTopBarControlsHost,
    closeBrowserChatPopout: () => setBrowserChatPopoutOpen(false),
    openBrowserChatPopout: () => setBrowserChatPopoutOpen(true),
    showSessionTransition,
  }
}
