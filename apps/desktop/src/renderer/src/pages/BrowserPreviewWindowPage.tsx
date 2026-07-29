import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import { CursorIcon, XIcon } from '@phosphor-icons/react'
import type {
  BrowserPagePreviewFrame,
  BrowserPagePreviewPointerEvent,
} from '@velaros-ai/browser/core/contracts'
import { Log } from '@velaros-ai/core'
import { Result } from '@velaros-ai/core/result'
import { useSearchParams } from 'react-router-dom'

import { useTimerScope } from '@hooks/generic'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/pages/BrowserPreviewWindowPage.module.css'

const StreamStartRetryMs = 900
const log = Log.tag('crew-browser-preview-window')

interface BrowserPreviewTarget {
  parentCrewSessionId: string
  instanceId: string
  title: string
}

interface BrowserPreviewWindowDragState {
  pointerId: number
  startPointerX: number
  startPointerY: number
  startWindowX: number
  startWindowY: number
}

function BrowserPreviewWindowPage(): ReactElement {
  const { t } = useI18n()
  const [searchParams] = useSearchParams()
  const timers = useTimerScope('BrowserPreviewWindowPage')
  const canvasRef = useRef<Nullable<HTMLCanvasElement>>(null)
  const lastAspectRatioRef = useRef<Nullable<number>>(null)
  const dragStateRef = useRef<Nullable<BrowserPreviewWindowDragState>>(null)
  const pendingWindowPositionRef = useRef<Nullable<{ x: number; y: number }>>(null)
  const dragFrameRef = useRef<Nullable<number>>(null)
  const [frame, setFrame] = useState<Nullable<BrowserPagePreviewFrame>>(null)
  const [pointer, setPointer] = useState<Nullable<BrowserPagePreviewPointerEvent>>(null)
  const [streamAvailable, setStreamAvailable] = useState(true)
  const target = useMemo<Nullable<BrowserPreviewTarget>>(() => {
    const parentCrewSessionId = searchParams.get('parentCrewSessionId')?.trim()
    const instanceId = searchParams.get('instanceId')?.trim()
    const title = searchParams.get('title')?.trim()
    if (!parentCrewSessionId || !instanceId || !title) return null
    return { parentCrewSessionId, instanceId, title }
  }, [searchParams])

  useEffect(() => {
    if (target) document.title = target.title
  }, [target])

  useEffect(
    () => () => {
      if (dragFrameRef.current !== null) window.cancelAnimationFrame(dragFrameRef.current)
    },
    []
  )

  const flushWindowPosition = (): void => {
    dragFrameRef.current = null
    const position = pendingWindowPositionRef.current
    pendingWindowPositionRef.current = null
    if (position) rendererIpc.app.moveCrewBrowserPreviewWindow(position)
  }

  const scheduleWindowPosition = (position: { x: number; y: number }): void => {
    pendingWindowPositionRef.current = position
    if (dragFrameRef.current !== null) return
    dragFrameRef.current = window.requestAnimationFrame(flushWindowPosition)
  }

  const stopWindowDrag = (event: React.PointerEvent<HTMLElement>): void => {
    const dragState = dragStateRef.current
    if (!dragState || dragState.pointerId !== event.pointerId) return
    dragStateRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (dragFrameRef.current !== null) {
      window.cancelAnimationFrame(dragFrameRef.current)
      flushWindowPosition()
    }
  }

  const handleWindowPointerDown = (event: React.PointerEvent<HTMLElement>): void => {
    if (!event.isPrimary || event.button !== 0) return
    const targetElement = event.target instanceof Element ? event.target : null
    if (targetElement?.closest('button')) return

    dragStateRef.current = {
      pointerId: event.pointerId,
      startPointerX: event.screenX,
      startPointerY: event.screenY,
      startWindowX: window.screenX,
      startWindowY: window.screenY,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    rendererIpc.app.activateCrewBrowserPreviewWindow()
  }

  const handleWindowPointerMove = (event: React.PointerEvent<HTMLElement>): void => {
    const dragState = dragStateRef.current
    if (!dragState || dragState.pointerId !== event.pointerId) return
    scheduleWindowPosition({
      x: dragState.startWindowX + event.screenX - dragState.startPointerX,
      y: dragState.startWindowY + event.screenY - dragState.startPointerY,
    })
  }

  useEffect(() => {
    if (!target) return

    let cancelled = false
    let streamStarted = false
    let drawing = false
    let pendingFrame: Nullable<BrowserPagePreviewFrame> = null
    let drawRequest: Nullable<number> = null
    let retryTimer: Nullable<ReturnType<typeof timers.after>> = null
    let didLogUnavailable = false

    const scheduleDraw = (): void => {
      if (cancelled || drawing || drawRequest !== null || !pendingFrame) return
      drawRequest = window.requestAnimationFrame(drawNextFrame)
    }

    const drawNextFrame = (): void => {
      drawRequest = null
      const nextFrame = pendingFrame
      if (cancelled || drawing || !nextFrame) return
      pendingFrame = null
      drawing = true

      const image = new Image()
      const finish = (): void => {
        drawing = false
        scheduleDraw()
      }
      image.onload = () => {
        if (cancelled) {
          finish()
          return
        }
        const canvas = canvasRef.current
        const width = image.naturalWidth
        const height = image.naturalHeight
        const context = canvas?.getContext('2d', { alpha: false })
        if (!canvas || !context || width <= 0 || height <= 0) {
          finish()
          return
        }

        // 只在 JPEG 完整解码后覆盖同一个 canvas；旧画面一直保留，因此不会换帧闪白。
        if (canvas.width !== width) canvas.width = width
        if (canvas.height !== height) canvas.height = height
        context.imageSmoothingEnabled = true
        context.imageSmoothingQuality = 'high'
        context.drawImage(image, 0, 0, width, height)

        const renderedFrame = { ...nextFrame, width, height }
        setFrame((currentFrame) =>
          currentFrame &&
          currentFrame.width === renderedFrame.width &&
          currentFrame.height === renderedFrame.height &&
          currentFrame.url === renderedFrame.url &&
          currentFrame.title === renderedFrame.title
            ? currentFrame
            : renderedFrame
        )
        setStreamAvailable(true)

        const aspectRatio = width / height
        if (
          Number.isFinite(aspectRatio) &&
          (!lastAspectRatioRef.current ||
            Math.abs(lastAspectRatioRef.current - aspectRatio) >= 0.005)
        ) {
          lastAspectRatioRef.current = aspectRatio
          void rendererIpc.app.setCrewBrowserPreviewAspectRatio(aspectRatio).catch((error) => {
            log.debug('浏览器画中画比例同步失败', { error: String(error) })
          })
        }
        finish()
      }
      image.onerror = finish
      image.src = nextFrame.dataUrl
    }

    const unsubscribePreview = rendererIpc.chat.onWorkspaceCrewBrowserPreviewEvent((event) => {
      if (event.kind === 'pointer') {
        // 指针不混入 JPEG；高频移动只更新一个轻量坐标，不触发图片解码。
        setPointer(event.pointer)
        return
      }
      // 解码跟不上时直接覆盖待处理项，永远只保留最新帧，避免拖窗期间形成任务队列。
      pendingFrame = event.frame
      scheduleDraw()
    })

    const startStream = async (): Promise<void> => {
      try {
        Result.unwrap(
          await rendererIpc.chat.startWorkspaceCrewBrowserPreviewStream({
            sessionId: target.parentCrewSessionId,
            instanceId: target.instanceId,
            maxWidth: Math.min(1_280, Math.max(720, Math.round(window.innerWidth * 2))),
            quality: 62,
          })
        )
        if (cancelled) {
          void rendererIpc.chat.stopWorkspaceCrewBrowserPreviewStream()
          return
        }
        streamStarted = true
        setStreamAvailable(true)
      } catch (error) {
        if (cancelled) return
        setStreamAvailable(false)
        if (!didLogUnavailable) {
          didLogUnavailable = true
          log.debug('后台浏览器实时画面尚未就绪，等待重新连接', {
            parentCrewSessionId: target.parentCrewSessionId,
            instanceId: target.instanceId,
            error: String(error),
          })
        }
        retryTimer = timers.after(StreamStartRetryMs, () => void startStream(), {
          label: 'browserPreview.streamRetry',
        })
      }
    }

    void startStream()
    return () => {
      cancelled = true
      retryTimer?.cancel()
      unsubscribePreview()
      pendingFrame = null
      if (drawRequest !== null) window.cancelAnimationFrame(drawRequest)
      if (streamStarted) void rendererIpc.chat.stopWorkspaceCrewBrowserPreviewStream()
    }
  }, [target, timers])

  if (!target)
    return <main className={styles.invalid}>{t('sidebar.crewBrowserPreviewUnavailable')}</main>

  const waitingLabel = streamAvailable
    ? t('sidebar.crewBrowserPreviewWaiting')
    : t('sidebar.crewBrowserPreviewUnavailable')
  const websiteTitle = frame?.title?.trim() || target.title

  return (
    <main className={styles.windowRoot}>
      <section
        className={styles.viewport}
        aria-label={t('sidebar.crewBrowserPreviewTitle')}
        onPointerDown={handleWindowPointerDown}
        onPointerMove={handleWindowPointerMove}
        onPointerUp={stopWindowDrag}
        onPointerCancel={stopWindowDrag}
      >
        <canvas ref={canvasRef} className={styles.previewCanvas} data-visible={!!frame} />
        {pointer && (
          <CursorIcon
            className={styles.agentPointer}
            data-pressed={pointer.phase === 'down'}
            size={18}
            weight="fill"
            style={{
              left: `${pointer.xRatio * 100}%`,
              top: `${pointer.yRatio * 100}%`,
            }}
            aria-hidden="true"
          />
        )}
        {!frame && (
          <div className={styles.waiting} aria-live="polite">
            {waitingLabel}
          </div>
        )}
        <div className={styles.floatingControls}>
          <span className={styles.title} title={websiteTitle}>
            {websiteTitle}
          </span>
          <button
            type="button"
            className={styles.closeButton}
            aria-label={t('common.close')}
            title={t('common.close')}
            onClick={() => void rendererIpc.app.closeCrewBrowserPreviewWindow()}
          >
            <XIcon size={13} weight="bold" />
          </button>
        </div>
      </section>
    </main>
  )
}

export { BrowserPreviewWindowPage }
