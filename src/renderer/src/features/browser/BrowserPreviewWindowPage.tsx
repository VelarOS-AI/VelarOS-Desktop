import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import { XIcon } from '@phosphor-icons/react'
import { isTerminalBrowserPreviewFailure } from '@velaros/ipc'
import { useSearchParams } from 'react-router-dom'

import { isNotNull, isNull, Log, toNullable, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import type {
  BrowserPagePreviewFrame,
  BrowserPagePreviewPointerEvent,
} from '@velaros-ai/velaros/browser/contracts'
import { BrowserFallbackVirtualPointer } from '@velaros-ai/velaros/browser/contracts'

import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/pages/BrowserPreviewWindowPage.module.css'

/**
 * 等待态重试节奏：开窗那几秒按 900ms 快投（页面往往正在起来，要跟手），之后降到 3s。
 *
 * 这里**没有重试上限**，因为等待态不是失败：一次模型回合加上页面打开，随便就超过
 * 任何「合理预算」，而按预算判死之后观察窗再也回不来（复用窗口不重挂 renderer，只能手动
 * 关掉重开）。真正「永不就绪」的情况由主进程按事实给终态码（宿主没装取帧端口），
 * 不靠这边等超时反推——反推出来的结论上一版就是错的。
 */
const StreamRetryFastMs = 900
const StreamRetrySlowMs = 3_000
const StreamRetryFastAttempts = 10
/**
 * 帧断供多久算「这条流可能已经不接在活页面上了」。
 *
 * 页面每次重挂（后台页面关掉、切标签页、用户关掉外部浏览器）都会换一个 driver 并
 * 把旧的 dispose 掉，而取帧流是在 start 那一刻焊死在旧 driver 上的：从此一帧不来，画面却
 * 还停在那张**已经不存在的页面**上。屏显没有任何线索，所以只能按帧断供来发现。
 */
const StreamFrameStaleMs = 6_000
const StreamLivenessCheckMs = 2_000
/** 终态复检间隔：结论一直摆着（不转圈），但设置改了之后窗口要能自己活过来。 */
const StreamTerminalRecheckMs = 30_000
const log = Log.tag('browser-preview-window')

/**
 * 观察窗状态机：等待中（值得重试）/ 已终止（重试无意义，必须给结论）。
 *
 * 终止只来自主进程的终态码，它是按事实（宿主端口 / 浏览器自动化模式）判的，不是等超时猜的；
 * `detail` 存的就是那条**原始结论文案**，缺席时才落到本地兜底句。存判据而不存成品字符串，
 * 是为了让取帧副作用不依赖 `t`——否则切语言会进 effect 依赖表，把正在推帧的 CDP screencast
 * 整条拆了重建。
 */
type BrowserPreviewStreamStatus =
  { kind: 'waiting' } | { kind: 'terminated'; detail: Nullable<string> }

interface BrowserPreviewTarget {
  sessionId: string
  browserScopeId: Nullable<string>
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
  const dragFrameRef = useRef<Nullable<ReturnType<typeof timers.nextFrame>>>(null)
  const [frame, setFrame] = useState<Nullable<BrowserPagePreviewFrame>>(null)
  const [pointer, setPointer] = useState<Nullable<BrowserPagePreviewPointerEvent>>(null)
  const [pointerIdle, setPointerIdle] = useState(false)
  const [streamStatus, setStreamStatus] = useState<BrowserPreviewStreamStatus>({ kind: 'waiting' })
  const target = useMemo<Nullable<BrowserPreviewTarget>>(() => {
    const sessionId = searchParams.get('sessionId')?.trim()
    const browserScopeId = searchParams.get('browserScopeId')?.trim()
    const title = searchParams.get('title')?.trim()
    if (!sessionId || !title) return null
    return { sessionId, browserScopeId: toNullable(browserScopeId), title }
  }, [searchParams])

  useEffect(() => {
    if (target) document.title = target.title
  }, [target])

  useEffect(
    () => () => {
      dragFrameRef.current?.cancel()
    },
    []
  )

  useEffect(() => {
    setPointerIdle(false)
    if (!pointer) return

    const idleTimer = timers.after(3_400, () => setPointerIdle(true), {
      label: 'browserPreview.pointerIdle',
    })
    return () => {
      idleTimer.cancel()
    }
  }, [pointer, timers])

  const flushWindowPosition = (): void => {
    dragFrameRef.current = null
    const position = pendingWindowPositionRef.current
    pendingWindowPositionRef.current = null
    if (position) rendererIpc.app.moveBrowserPreviewWindow(position)
  }

  const scheduleWindowPosition = (position: { x: number; y: number }): void => {
    pendingWindowPositionRef.current = position
    if (isNotNull(dragFrameRef.current)) return
    dragFrameRef.current = timers.nextFrame(flushWindowPosition, {
      label: 'browserPreview.windowDrag',
    })
  }

  const stopWindowDrag = (event: React.PointerEvent<HTMLElement>): void => {
    const dragState = dragStateRef.current
    if (!dragState || dragState.pointerId !== event.pointerId) return
    dragStateRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (isNotNull(dragFrameRef.current)) {
      dragFrameRef.current.cancel()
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
    rendererIpc.app.activateBrowserPreviewWindow()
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
    /** 主进程侧确实有一条流挂在这个 sender 上；失败重挂后必须先落回 false。 */
    let streamLive = false
    let establishing = false
    let lastFrameAt = 0
    let drawing = false
    let pendingFrame: Nullable<BrowserPagePreviewFrame> = null
    let drawRequest: Nullable<ReturnType<typeof timers.nextFrame>> = null
    let retryTimer: Nullable<ReturnType<typeof timers.after>> = null
    let attempts = 0
    /** 上一次转终态的时刻；终态只是「按当下事实取不到帧」，世界变了要能自己回来。 */
    let terminatedAt: Nullable<number> = null

    const scheduleDraw = (): void => {
      if (cancelled || drawing || isNotNull(drawRequest) || !pendingFrame) return
      drawRequest = timers.nextFrame(drawNextFrame, { label: 'browserPreview.drawFrame' })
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
        // 必须走函数式更新并复用旧对象：这行每帧都跑，直接 set 一个新字面量会让状态身份
        // 每帧变一次，把观察窗按帧率重渲染（前身是布尔值，天然幂等，改成对象后不复用就退化）。
        setStreamStatus((current) => (current.kind === 'waiting' ? current : { kind: 'waiting' }))

        const aspectRatio = width / height
        if (
          Number.isFinite(aspectRatio) &&
          (!lastAspectRatioRef.current ||
            Math.abs(lastAspectRatioRef.current - aspectRatio) >= 0.005)
        ) {
          lastAspectRatioRef.current = aspectRatio
          void rendererIpc.app.setBrowserPreviewAspectRatio(aspectRatio).catch((error) => {
            log.debug('浏览器画中画比例同步失败', { error: String(error) })
          })
        }
        finish()
      }
      image.onerror = finish
      image.src = nextFrame.dataUrl
    }

    const unsubscribePreview = rendererIpc.chat.onBrowserPreviewEvent((event) => {
      if (event.kind === 'pointer') {
        // 指针不混入 JPEG；高频移动只更新一个轻量坐标，不触发图片解码。
        setPointer(event.pointer)
        return
      }
      // 解码跟不上时直接覆盖待处理项，永远只保留最新帧，避免拖窗期间形成任务队列。
      lastFrameAt = Date.now()
      pendingFrame = event.frame
      scheduleDraw()
    })

    const terminate = (detail: Nullable<string>, error: unknown): void => {
      const firstTermination = isNull(terminatedAt)
      terminatedAt = Date.now()
      // 复用旧对象 + 只记第一次：终态每隔一段会复检一次，两处都不能按复检频率抖动。
      setStreamStatus((current) =>
        current.kind === 'terminated' && current.detail === detail
          ? current
          : { kind: 'terminated', detail }
      )
      if (!firstTermination) return

      log.warn('浏览器观察窗取帧终止', {
        sessionId: target.sessionId,
        browserScopeId: target.browserScopeId,
        attempts,
        detail,
        error: AppError.getMessage(error),
      })
    }

    /**
     * 建流 / 重挂走同一条路：主进程的 start handler 会先停掉本 sender 上的旧流，所以「重挂」
     * 就是再调一次 start——不需要第二套接口，也不会留下两条流抢同一个页面。
     */
    const establishStream = async (): Promise<void> => {
      if (cancelled || establishing) return
      establishing = true
      attempts += 1
      try {
        Result.unwrap(
          await rendererIpc.chat.startBrowserPreviewStream({
            sessionId: target.sessionId,
            browserScopeId: toOptional(target.browserScopeId),
            maxWidth: Math.min(1_280, Math.max(720, Math.round(window.innerWidth * 2))),
            quality: 62,
          })
        )
        if (cancelled) {
          void rendererIpc.chat.stopBrowserPreviewStream()
          return
        }
        streamLive = true
        attempts = 0
        terminatedAt = null
        lastFrameAt = Date.now()
        setStreamStatus({ kind: 'waiting' })
      } catch (error) {
        if (cancelled) return

        // 重挂失败 = 之前那张页面确实没了：立刻撤掉画面，让等待浮层重新出现。留着旧帧就是
        // 拿一张不存在的页面冒充实时画面——这比空窗糟糕得多，因为它看起来完全正常。
        if (streamLive) {
          streamLive = false
          pendingFrame = null
          setFrame(null)
          setPointer(null)
        }

        // 终态与等待态分流：判据是 AppError code（isTerminalBrowserPreviewFailure），
        // 主进程给的 message 直接当结论展示——它比任何本地兜底文案都更接近真实原因。
        const failure = AppError.from(error)
        if (isTerminalBrowserPreviewFailure(failure.code)) {
          terminate(failure.message, error)
          return
        }

        // 到这里就是等待态：复检发现终态原因已经消失（比如页面还没打开）
        // 时必须交还给等待态节奏，否则终态复检与等待重投会同时在跑。
        terminatedAt = null
        setStreamStatus((current) => (current.kind === 'waiting' ? current : { kind: 'waiting' }))

        // 只记第一次：等待态在重投，逐次记会把日志刷成噪音，而首因就够定位了。
        if (attempts === 1) {
          log.debug('浏览器页面尚未就绪，观察窗进入等待重试', {
            sessionId: target.sessionId,
            browserScopeId: target.browserScopeId,
            error: AppError.getMessage(error),
          })
        }
        retryTimer = timers.after(
          attempts <= StreamRetryFastAttempts ? StreamRetryFastMs : StreamRetrySlowMs,
          () => void establishStream(),
          { label: 'browserPreview.streamRetry' }
        )
      } finally {
        establishing = false
      }
    }

    /**
     * 守望：观察窗的每一种「不动」都在这里被推回去重挂，唯一的动作就是再建一次流。
     *
     * - **帧断供**：既可能是页面被换掉（流成了孤儿），也可能只是页面静止不动。重挂两种都收敛：
     *   页面还活着，CDP 重启 screencast 会立刻补一帧（顺带保证画面新鲜）；页面已经没了，
     *   重挂会失败并把画面撤回等待态，然后按等待态节奏继续等。
     * - **终态复检**：终态是「按当下的宿主与设置取不到帧」，不是宇宙定律。用户按结论去改了
     *   浏览器自动化模式之后，这个窗口必须自己回来——不能只剩「关掉重开」一条路。
     */
    const livenessTimer = timers.every(
      StreamLivenessCheckMs,
      () => {
        if (cancelled || establishing) return
        if (isNotNull(terminatedAt)) {
          if (Date.now() - terminatedAt >= StreamTerminalRecheckMs) void establishStream()
          return
        }
        if (!streamLive || Date.now() - lastFrameAt < StreamFrameStaleMs) return
        void establishStream()
      },
      { label: 'browserPreview.streamLiveness' }
    )

    void establishStream()
    return () => {
      cancelled = true
      retryTimer?.cancel()
      livenessTimer.cancel()
      unsubscribePreview()
      pendingFrame = null
      drawRequest?.cancel()
      if (streamLive) void rendererIpc.chat.stopBrowserPreviewStream()
    }
  }, [target, timers])

  if (!target) return <main className={styles.invalid}>{t('sidebar.browserPreviewInvalid')}</main>

  const resolveStatusLabel = (): string => {
    if (streamStatus.kind === 'waiting') return t('sidebar.browserPreviewWaiting')

    return streamStatus.detail ?? t('sidebar.browserPreviewNeverReady')
  }
  const waitingLabel = resolveStatusLabel()
  const websiteTitle = frame?.title?.trim() || target.title

  return (
    <main className={styles.windowRoot}>
      <section
        className={styles.viewport}
        aria-label={t('sidebar.browserPreviewTitle')}
        onPointerDown={handleWindowPointerDown}
        onPointerMove={handleWindowPointerMove}
        onPointerUp={stopWindowDrag}
        onPointerCancel={stopWindowDrag}
      >
        <canvas ref={canvasRef} className={styles.previewCanvas} data-visible={!!frame} />
        {pointer && (
          <span
            className={styles.agentPointer}
            data-action={pointer.action}
            data-phase={pointer.phase}
            data-idle={pointerIdle}
            style={{
              left: `${pointer.xRatio * 100}%`,
              top: `${pointer.yRatio * 100}%`,
              width: `${BrowserFallbackVirtualPointer.width}px`,
              height: `${BrowserFallbackVirtualPointer.height}px`,
            }}
            aria-hidden="true"
          >
            <svg
              className={styles.agentPointerGlyph}
              viewBox={BrowserFallbackVirtualPointer.viewBox}
              focusable="false"
              style={{ filter: BrowserFallbackVirtualPointer.filter }}
            >
              <path
                d={BrowserFallbackVirtualPointer.path}
                fill={BrowserFallbackVirtualPointer.fill}
                stroke={BrowserFallbackVirtualPointer.stroke}
                strokeWidth={BrowserFallbackVirtualPointer.strokeWidth}
                strokeLinejoin="round"
              />
            </svg>
          </span>
        )}
        {!frame && (
          <div
            className={styles.waiting}
            aria-live="polite"
            data-terminated={streamStatus.kind === 'terminated'}
          >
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
            onClick={() => void rendererIpc.app.closeBrowserPreviewWindow()}
          >
            <XIcon size={13} weight="bold" />
          </button>
        </div>
      </section>
    </main>
  )
}

export { BrowserPreviewWindowPage }
