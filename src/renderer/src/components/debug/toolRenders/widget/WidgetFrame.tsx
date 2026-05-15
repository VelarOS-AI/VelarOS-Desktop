import React, { useEffect, useRef, useState } from 'react'

import { useEventListener, useLatest, useMemoizedFn } from '@hooks/generic'
import { useIntersectionObserver } from '@hooks/ui/useIntersectionObserver'

import { clampHeight, readString } from './widgetArgs.utils'
import { WIDGET_IFRAME_SANDBOX, WIDGET_MSG_OPEN_LINK, WIDGET_MSG_RESIZE, WIDGET_MSG_SEND_PROMPT } from './widgetToolConstants'

import styles from '@/styles/components/debug/toolRenders/widget/WidgetToolRender.module.css'

export interface WidgetFrameProps {
  html: string
  initialHeight: number
  reloadKey: number
  title: string
}

export function WidgetFrame({
  html,
  initialHeight,
  reloadKey,
  title,
}: WidgetFrameProps): React.ReactElement {
  const { ref: hostRef, isIntersecting: isInViewport } = useIntersectionObserver<HTMLDivElement>({
    threshold: 0.01,
  })
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const blobUrlRef = useRef<string | null>(null)
  const heightRef = useRef(initialHeight)
  const [height, setHeight] = useState(initialHeight)
  const titleLatest = useLatest(title)

  useEffect(() => {
    heightRef.current = initialHeight
    setHeight(initialHeight)
  }, [initialHeight, reloadKey])

  useEffect(() => {
    const host = hostRef.current

    if (!host) {
      return undefined
    }

    host.replaceChildren()

    if (!isInViewport) {
      return undefined
    }

    const revokeCurrentBlob = (): void => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current)
        blobUrlRef.current = null
      }
    }

    const createBlobUrl = (): string => URL.createObjectURL(new Blob([html], { type: 'text/html' }))
    const iframe = document.createElement('iframe')
    iframe.className = styles.frame
    iframe.title = title
    iframe.referrerPolicy = 'no-referrer'
    iframe.setAttribute('sandbox', WIDGET_IFRAME_SANDBOX)
    iframe.style.height = `${heightRef.current}px`
    iframe.style.opacity = '0'

    let loadCount = 0
    const handleLoad = (): void => {
      loadCount += 1

      if (loadCount === 1) {
        const nextUrl = createBlobUrl()
        revokeCurrentBlob()
        blobUrlRef.current = nextUrl
        iframe.src = nextUrl
        return
      }

      iframe.style.opacity = '1'
      iframe.removeEventListener('load', handleLoad)
    }

    iframe.addEventListener('load', handleLoad)

    const firstUrl = createBlobUrl()
    blobUrlRef.current = firstUrl
    iframe.src = firstUrl
    host.appendChild(iframe)
    iframeRef.current = iframe

    return () => {
      iframe.removeEventListener('load', handleLoad)
      iframe.remove()
      iframeRef.current = null
      revokeCurrentBlob()
    }
  }, [html, isInViewport, reloadKey, title])

  useEffect(() => {
    heightRef.current = height
    if (iframeRef.current) {
      iframeRef.current.style.height = `${height}px`
    }
  }, [height])

  const handleIframeMessage = useMemoizedFn((event: MessageEvent): void => {
    const iframeWindow = iframeRef.current?.contentWindow
    if (!iframeWindow || event.source !== iframeWindow) {
      return
    }

    const data = event.data as {
      type?: unknown
      height?: unknown
      prompt?: unknown
      url?: unknown
    }
    if (!data || typeof data !== 'object') {
      return
    }

    if (data.type === WIDGET_MSG_RESIZE && typeof data.height === 'number') {
      const nextHeight = clampHeight(data.height)
      heightRef.current = nextHeight
      setHeight(nextHeight)
      return
    }

    if (data.type === WIDGET_MSG_SEND_PROMPT) {
      const prompt = readString(data.prompt)
      if (prompt) {
        window.dispatchEvent(
          new CustomEvent('velaros:widget-prompt', {
            detail: { prompt, title: titleLatest.current },
          })
        )
      }
      return
    }

    if (data.type === WIDGET_MSG_OPEN_LINK) {
      const url = readString(data.url)
      if (url) {
        window.open(url, '_blank', 'noopener,noreferrer')
      }
    }
  })

  useEventListener('message', handleIframeMessage)

  return <div ref={hostRef} className={styles.frameHost} style={{ minHeight: height }} />
}
