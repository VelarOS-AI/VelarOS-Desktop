import {
  type ReactElement,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import type { TimerLease } from '@velaros-ai/core/utils/TimerScope'

import { useMemoizedFn, useTimerScope } from '@hooks/generic'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import type { BrowserScreenshotShutter } from '../hooks/browserPageStage.shared'

import styles from './BrowserWorkspaceStage.module.css'

const log = Log.tag('BrowserScreenshotShutter')

/** 缩略图停多久自己滑走；鼠标停在上面不走，移开后重新计时。 */
const ThumbnailRestMs = 4_000
/** 从整页缩进角落。 */
const FlyMs = 460
/** 滑出去。 */
const LeaveMs = 240
/** 缩略图的宽：舞台宽的这么一份，夹在上下限之间；高按页面比例，太高就按高收。 */
const ThumbnailWidthShare = 0.2
const ThumbnailMinWidth = 96
const ThumbnailMaxWidth = 168
const ThumbnailMaxHeight = 220

interface BrowserScreenshotShutterViewProps {
  shutter: BrowserScreenshotShutter
  viewportRef: RefObject<Nullable<HTMLDivElement>>
  onDone: (id: number) => void
}

interface ThumbnailSize {
  width: number
  height: number
}

/**
 * 手机截屏那样的反馈：按下去整块舞台白闪一下；截图好了，从页面原位缩进左下角的缩略图，
 * 下面一行小字说它去了哪（进了输入框 / 只存了盘）。停几秒自己滑走，鼠标停在上面不走，点它打开截图。
 * 一次快门一个实例（按 id 换 key），新按一次旧的直接让位。
 */
export function BrowserScreenshotShutterView({
  shutter,
  viewportRef,
  onDone,
}: BrowserScreenshotShutterViewProps): ReactElement {
  const { t } = useI18n()
  const timers = useTimerScope('BrowserScreenshotShutter')
  const dockRef = useRef<HTMLDivElement>(null)
  const thumbnailRef = useRef<HTMLButtonElement>(null)
  const restTimerRef = useRef<Nullable<TimerLease>>(null)
  const leavingRef = useRef(false)
  const [imageUrl, setImageUrl] = useState<Nullable<string>>(null)
  const [size, setSize] = useState<Nullable<ThumbnailSize>>(null)
  const [landed, setLanded] = useState(false)
  const { id, sessionId, screenshot } = shutter

  // 截好了才读图：文件字节走会话校验过的附件读取，做成对象地址给缩略图
  useEffect(() => {
    if (!screenshot) return undefined
    let cancelled = false
    let objectUrl: Nullable<string> = null
    void (async () => {
      try {
        const file = Result.unwrap(
          await rendererIpc.chat.readLocalAttachmentFile({
            sessionId,
            path: screenshot.path,
            mediaType: 'image/png',
            expectedSize: screenshot.bytes || undefined,
          })
        )
        if (cancelled) return
        const buffer = new ArrayBuffer(file.data.byteLength)
        new Uint8Array(buffer).set(file.data)
        objectUrl = URL.createObjectURL(new Blob([buffer], { type: file.mediaType || 'image/png' }))
        setImageUrl(objectUrl)
      } catch (error) {
        log.warn('截图缩略图没读出来', { path: screenshot.path, error: AppError.getMessage(error) })
        if (!cancelled) onDone(id)
      }
    })()
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [id, onDone, screenshot, sessionId])

  // 图到了先定尺寸：缩略图与截图同比例（截的就是可视区域，也就是页面画出来的那一块），飞的时候才能严丝合缝
  useLayoutEffect(() => {
    if (!imageUrl || !screenshot) return
    const shell = dockRef.current?.parentElement
    if (!shell) return
    const ratio = screenshot.width > 0 ? screenshot.height / screenshot.width : 1
    let width = Math.min(
      ThumbnailMaxWidth,
      Math.max(ThumbnailMinWidth, shell.clientWidth * ThumbnailWidthShare)
    )
    if (width * ratio > ThumbnailMaxHeight) width = ThumbnailMaxHeight / ratio
    setSize({ width: Math.round(width), height: Math.round(width * ratio) })
  }, [imageUrl, screenshot])

  const leave = useMemoizedFn((): void => {
    if (leavingRef.current) return
    leavingRef.current = true
    restTimerRef.current?.cancel()
    const dock = dockRef.current
    if (!dock) {
      onDone(id)
      return
    }
    const animation = dock.animate(
      [
        { transform: 'translateX(0)', opacity: 1 },
        { transform: 'translateX(calc(-100% - 1.5rem))', opacity: 0 },
      ],
      { duration: LeaveMs, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' }
    )
    animation.onfinish = () => onDone(id)
  })

  const rest = useMemoizedFn((): void => {
    restTimerRef.current?.cancel()
    restTimerRef.current = timers.after(ThumbnailRestMs, leave, {
      label: 'browser-screenshot-thumbnail-rest',
    })
  })

  // 尺寸定了就飞：FLIP，从页面画在屏幕上的那一块（模拟分辨率时 webview 按比例缩放摆在舞台中间）缩到缩略图
  useLayoutEffect(() => {
    if (!size) return
    const thumbnail = thumbnailRef.current
    const mount = viewportRef.current
    if (!thumbnail || !mount) return
    const from = (mount.querySelector('webview') ?? mount).getBoundingClientRect()
    const to = thumbnail.getBoundingClientRect()
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduceMotion || to.width <= 0 || to.height <= 0) {
      setLanded(true)
      rest()
      return
    }
    const animation = thumbnail.animate(
      [
        {
          transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`,
          borderRadius: '0px',
          borderWidth: '0px',
        },
        { transform: 'translate(0, 0) scale(1, 1)' },
      ],
      { duration: FlyMs, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }
    )
    animation.onfinish = () => {
      setLanded(true)
      rest()
    }
    return () => animation.cancel()
  }, [rest, size, viewportRef])

  const open = (): void => {
    if (!screenshot) return
    void rendererIpc.system.openPath(sessionId, screenshot.path)
    leave()
  }

  return (
    <>
      <div className={styles.screenshotFlash} aria-hidden="true" />
      {!!imageUrl && (
        <div
          ref={dockRef}
          className={styles.screenshotDock}
          style={size ? { width: size.width } : { visibility: 'hidden' }}
          onPointerEnter={() => restTimerRef.current?.cancel()}
          onPointerLeave={() => {
            if (landed && !leavingRef.current) rest()
          }}
        >
          <button
            ref={thumbnailRef}
            type="button"
            className={styles.screenshotThumbnail}
            style={size ? { height: size.height } : undefined}
            aria-label={t('browser.openScreenshot')}
            title={
              screenshot ? `${t('browser.openScreenshot')} · ${screenshot.relativePath}` : undefined
            }
            onClick={open}
          >
            <img src={imageUrl} alt="" draggable={false} />
          </button>
          <span className={styles.screenshotCaption} data-visible={landed} role="status">
            {t(
              shutter.addedToComposer
                ? 'browser.screenshotAddedToComposer'
                : 'browser.screenshotSaved'
            )}
          </span>
        </div>
      )}
    </>
  )
}
