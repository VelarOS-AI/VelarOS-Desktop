import { type ReactElement, type ReactNode, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { isPresent } from '@velaros-ai/core'

import { useEventListener, useLatest, useMemoizedFn } from '@/hooks/generic'

interface ChatPopoutWindowProps {
  title: string
  windowName: string
  children: ReactNode
  onClose: () => void
  /** 换一个值就把已经开着的窗口提到前面（再点一次入口时用）；不给就只在打开时聚焦一次。 */
  focusRequest?: number
}

const PopoutWindowFeatures = ['popup=yes', 'width=480', 'height=720'].join(',')
const PopoutRootId = 'velaros-linked-chat-popout-root'

/** 弹出窗口自己的底样式放在最后：抄过来的样式都插在它前面，层叠顺序跟一开始一样。 */
function prepareDocumentChrome(targetDocument: Document): HTMLStyleElement {
  targetDocument.head.replaceChildren()

  const base = targetDocument.createElement('base')
  base.href = window.location.href
  targetDocument.head.appendChild(base)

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
  return windowStyle
}

function isStylesheetNode(node: Node): boolean {
  return (
    node.nodeName === 'STYLE' ||
    (node.nodeName === 'LINK' && (node as HTMLLinkElement).rel === 'stylesheet')
  )
}

/**
 * 主窗口的样式表抄进弹出窗口并一直跟着：懒加载的组件后来才插进来的样式、开发时热更新改掉的样式都跟上，
 * 不然弹出窗口里后加载的面板没有样式。返回停止跟随的函数。
 */
function mirrorDocumentStyles(targetDocument: Document, windowStyle: Node): () => void {
  const clones = new Map<Node, Node>()
  const copy = (node: Node): void => {
    if (!isStylesheetNode(node) || clones.has(node)) return
    const clone = node.cloneNode(true)
    clones.set(node, clone)
    targetDocument.head.insertBefore(clone, windowStyle)
  }
  const drop = (node: Node): void => {
    const clone = clones.get(node)
    if (!clone) return
    clone.parentNode?.removeChild(clone)
    clones.delete(node)
  }

  document.querySelectorAll('style, link[rel="stylesheet"]').forEach(copy)
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.target === document.head) {
        record.addedNodes.forEach(copy)
        record.removedNodes.forEach(drop)
        continue
      }
      // 样式节点里的文字换了（热更新）：整份跟着换
      const owner =
        record.target.nodeType === Node.TEXT_NODE ? record.target.parentNode : record.target
      const clone = owner ? clones.get(owner) : undefined
      if (owner && clone) clone.textContent = owner.textContent
    }
  })
  observer.observe(document.head, { childList: true, subtree: true, characterData: true })
  return () => observer.disconnect()
}

/** 根元素上的主题（data-theme、内联的主题变量）、语言与平台标记抄过去，并跟着主窗口切主题。 */
function mirrorRootAttributes(targetDocument: Document): () => void {
  const source = document.documentElement
  const target = targetDocument.documentElement
  const sync = (): void => {
    for (const attribute of [...target.attributes])
      if (!source.hasAttribute(attribute.name)) target.removeAttribute(attribute.name)
    for (const attribute of [...source.attributes])
      target.setAttribute(attribute.name, attribute.value)
  }

  sync()
  const observer = new MutationObserver(sync)
  observer.observe(source, { attributes: true })
  return () => observer.disconnect()
}

/** 写好弹出窗口的文档，开始跟随主窗口的样式与主题；返回挂 portal 的根节点与停止跟随的函数。 */
function preparePopoutDocument(
  popoutWindow: Window,
  title: string
): { root: HTMLElement; stopMirroring: () => void } {
  const targetDocument = popoutWindow.document

  targetDocument.title = title
  const windowStyle = prepareDocumentChrome(targetDocument)
  const stopMirroringStyles = mirrorDocumentStyles(targetDocument, windowStyle)
  const stopMirroringRoot = mirrorRootAttributes(targetDocument)

  const root = targetDocument.createElement('div')
  root.id = PopoutRootId
  targetDocument.body.replaceChildren(root)
  return {
    root,
    stopMirroring: () => {
      stopMirroringStyles()
      stopMirroringRoot()
    },
  }
}

/**
 * 舞台联动聊天的通用弹出窗口。只搬运现有 React 会话面，不创建第二个聊天运行时。
 */
export function ChatPopoutWindow({
  title,
  windowName,
  children,
  onClose,
  focusRequest,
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
    const popout = preparePopoutDocument(popoutWindow, initialTitleRef.current)
    setContainer(popout.root)
    popoutWindow.focus()

    return () => {
      popout.stopMirroring()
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

  useEffect(() => {
    const popoutWindow = popoutWindowRef.current
    if (!focusRequest || !popoutWindow || popoutWindow.closed) return

    popoutWindow.focus()
  }, [focusRequest])

  return container ? createPortal(children, container) : null
}
