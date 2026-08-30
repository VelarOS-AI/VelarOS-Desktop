import { type ReactElement, type ReactNode, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isPresent } from '@velaros-ai/core'

import { useEventListener, useLatest, useMemoizedFn } from '@hooks/generic'

interface ChatPopoutWindowProps {
  title: string
  windowName: string
  children: ReactNode
  onClose: () => void
}

const PopoutWindowFeatures = ['popup=yes', 'width=480', 'height=720'].join(',')
const PopoutRootId = 'velaros-linked-chat-popout-root'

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
    #${PopoutRootId} {
      width: 100%;
      height: 100%;
      min-height: 0;
      margin: 0;
      overflow: hidden;
      background: var(--background, #ffffff);
    }
  `
  targetDocument.head.appendChild(windowStyle)
}

function preparePopoutDocument(popoutWindow: Window, title: string): HTMLElement {
  const targetDocument = popoutWindow.document

  targetDocument.title = title
  targetDocument.documentElement.lang = document.documentElement.lang
  targetDocument.documentElement.className = document.documentElement.className
  targetDocument.documentElement.dataset.hostPlatform =
    document.documentElement.dataset.hostPlatform ?? 'other'
  cloneDocumentChrome(targetDocument)

  const root = targetDocument.createElement('div')
  root.id = PopoutRootId
  targetDocument.body.replaceChildren(root)
  return root
}

/**
 * 舞台联动聊天的通用弹出窗口。只搬运现有 React 会话面，不创建第二个聊天运行时。
 */
export function ChatPopoutWindow({
  title,
  windowName,
  children,
  onClose,
}: ChatPopoutWindowProps): Nullable<ReactElement> {
  const onCloseLatest = useLatest(onClose)
  const initialTitleRef = useRef(title)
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
    const popoutWindow = window.open('about:blank', windowName, PopoutWindowFeatures)

    if (!popoutWindow) {
      onCloseLatest.current()
      return
    }

    popoutWindowRef.current = popoutWindow
    setContainer(preparePopoutDocument(popoutWindow, initialTitleRef.current))
    popoutWindow.focus()

    return () => {
      setContainer(null)
      popoutWindowRef.current = null

      if (!popoutWindow.closed) popoutWindow.close()
    }
  }, [onCloseLatest, windowName])

  useEffect(() => {
    const popoutWindow = popoutWindowRef.current
    if (!popoutWindow || popoutWindow.closed) return

    popoutWindow.document.title = title
  }, [title])

  return container ? createPortal(children, container) : null
}
