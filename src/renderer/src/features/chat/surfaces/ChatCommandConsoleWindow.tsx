import { type ReactElement, type ReactNode, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { isPresent } from '@velaros-ai/core'

import { ChatCommandConsoleWindowFrameName } from '@shared/constants/windows'
import { useEventListener, useLatest, useMemoizedFn } from '@/hooks/generic'
import { rendererIpc } from '@/ipc'

interface ChatCommandConsoleWindowProps {
  activationRequest: number
  children: ReactNode
  title: string
  onClose: () => void
}

const CommandConsoleWindowFeatures = ['popup=yes', 'width=920', 'height=620'].join(',')
const CommandConsoleRootId = 'velaros-chat-command-console-root'

function syncDocumentIdentity(targetDocument: Document): void {
  targetDocument.documentElement.lang = document.documentElement.lang
  targetDocument.documentElement.className = document.documentElement.className
  targetDocument.documentElement.style.cssText = document.documentElement.style.cssText
  targetDocument.documentElement.dataset.hostPlatform =
    document.documentElement.dataset.hostPlatform ?? 'other'
}

function cloneDocumentChrome(targetDocument: Document): void {
  targetDocument.head.replaceChildren()

  const base = targetDocument.createElement('base')
  base.href = window.location.href
  targetDocument.head.appendChild(base)

  document.querySelectorAll('style, link[rel="stylesheet"]').forEach((node) => {
    targetDocument.head.appendChild(node.cloneNode(true))
  })

  const windowStyle = targetDocument.createElement('style')
  windowStyle.textContent = `
    html,
    body,
    #${CommandConsoleRootId} {
      width: 100%;
      height: 100%;
      min-height: 0;
      margin: 0;
      overflow: hidden;
      color: var(--foreground);
      background: var(--card);
    }
  `
  targetDocument.head.appendChild(windowStyle)
}

function preparePopoutDocument(popoutWindow: Window, title: string): HTMLElement {
  const targetDocument = popoutWindow.document

  cloneDocumentChrome(targetDocument)
  syncDocumentIdentity(targetDocument)
  targetDocument.title = title

  const root = targetDocument.createElement('div')
  root.id = CommandConsoleRootId
  targetDocument.body.replaceChildren(root)
  return root
}

/**
 * 命令台原生子窗：React 与命令状态仍归主 renderer，一份运行时通过 portal 投影到独立窗口。
 * 子窗没有 preload，不能自行越过现有 IPC/会话所有权边界。
 */
export function ChatCommandConsoleWindow({
  activationRequest,
  children,
  title,
  onClose,
}: ChatCommandConsoleWindowProps): Nullable<ReactElement> {
  const onCloseLatest = useLatest(onClose)
  const titleLatest = useLatest(title)
  const popoutWindowRef = useRef<Window>(null)
  const [container, setContainer] = useState<Nullable<HTMLElement>>(null)

  const handlePopoutBeforeUnload = useMemoizedFn((): void => {
    popoutWindowRef.current = null
    setContainer(null)
    onCloseLatest.current()
  })

  useEventListener('beforeunload', handlePopoutBeforeUnload, {
    enable: isPresent(container),
    target: (): Window | undefined => {
      const popoutWindow = popoutWindowRef.current
      if (!popoutWindow) return undefined
      return popoutWindow
    },
  })

  useEffect(() => {
    const popoutWindow = window.open(
      'about:blank',
      ChatCommandConsoleWindowFrameName,
      CommandConsoleWindowFeatures
    )

    if (!popoutWindow) {
      onCloseLatest.current()
      return
    }

    popoutWindowRef.current = popoutWindow
    setContainer(preparePopoutDocument(popoutWindow, titleLatest.current))
    popoutWindow.focus()

    return () => {
      setContainer(null)
      popoutWindowRef.current = null

      if (!popoutWindow.closed) popoutWindow.close()
    }
  }, [onCloseLatest, titleLatest])

  useEffect(() => {
    const popoutWindow = popoutWindowRef.current
    if (!popoutWindow || popoutWindow.closed) return

    popoutWindow.document.title = title
  }, [title])

  useEffect(() => {
    const popoutWindow = popoutWindowRef.current
    if (!popoutWindow || popoutWindow.closed) return

    void rendererIpc.app
      .focusCommandConsoleWindow()
      .then((focused) => {
        if (!focused) popoutWindow.focus()
      })
      .catch(() => popoutWindow.focus())
  }, [activationRequest])

  useEffect(() => {
    const popoutWindow = popoutWindowRef.current
    if (!popoutWindow || popoutWindow.closed) return undefined

    const syncTheme = (): void => syncDocumentIdentity(popoutWindow.document)
    const themeObserver = new MutationObserver(syncTheme)
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'lang', 'style'],
    })

    const syncStyles = (): void => {
      cloneDocumentChrome(popoutWindow.document)
      syncDocumentIdentity(popoutWindow.document)
      popoutWindow.document.title = titleLatest.current
    }
    const styleObserver = new MutationObserver(syncStyles)
    styleObserver.observe(document.head, {
      attributes: true,
      childList: true,
      characterData: true,
      subtree: true,
    })

    return () => {
      themeObserver.disconnect()
      styleObserver.disconnect()
    }
  }, [container, titleLatest])

  return container ? createPortal(children, container) : null
}
