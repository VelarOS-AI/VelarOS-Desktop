/**
 * AI 动态引导气泡：内容（标题/正文/选项/输入）由编排器经 guide_op 逐步下发，
 * 文案是最终字符串。与静态 TourOverlay 共用样式与几何计算；差异：
 * - 应答模型：选项点选 / 自由输入 / 继续 / 结束，统一回报给主进程中继；
 * - 锚点缺失不跳步，一律降级居中卡片（编排器自行决定下一步）。
 *
 * 组件按 bubbleId 重挂载（宿主传 key），内部状态天然复位。
 */
import {
  type CSSProperties,
  type ReactElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import type { VelarHookGuideBubbleInput } from '@velaros/ipc'
import { type VelarHookGuideResultKind } from '@velaros/ipc'
import { useMemoizedFn } from 'ahooks'

import { StyleUtils } from '@velaros-ai/ui'
import { isEmpty } from '@velaros-ai/velaros/core'

import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { useI18n } from '@/i18n/core/I18nContext'

import {
  type BubbleSize,
  buildScrimClipPath,
  computeBubblePosition,
  ConnectorClassBySide,
  inflateSpotlightRect,
  isSameSpotlightRect,
  type SpotlightRect,
} from '../model/bubbleGeometry'
import { acquireStageBackdrop } from '../model/stageBackdropLock'
import { findTourAnchorElement, type TourAnchorId, TourAnchorSelectors } from '../model/tourAnchors'

import styles from '@/styles/features/TourOverlay.module.css'

const cx = StyleUtils.bindCx(styles)

const AnchorPollIntervalMs = 150
/** 动态气泡锚点等待上限：超时降级居中，不能让 AI 引导卡死。 */
const AnchorPollTimeoutMs = 4000
const SpotlightPadding = 6
const HoleRadiusPx = 10
const HoleIrisInflatePx = 42

export interface DynamicGuideAnswer {
  kind: VelarHookGuideResultKind
  optionId?: string
  text?: string
}

interface DynamicGuideOverlayProps {
  bubbleId: string
  bubble: VelarHookGuideBubbleInput
  onAnswer: (answer: DynamicGuideAnswer) => Promise<void>
}

function resolveKnownAnchorId(anchorId: LooseOptional<string>): Nullable<TourAnchorId> {
  if (!anchorId) return null
  return Object.hasOwn(TourAnchorSelectors, anchorId) ? (anchorId as TourAnchorId) : null
}

export function DynamicGuideOverlay({
  bubbleId,
  bubble,
  onAnswer,
}: DynamicGuideOverlayProps): Nullable<ReactElement> {
  // 舞台激活期间中和全应用 backdrop-filter 图层（与静态 tour 同一把锁）。
  useEffect(() => acquireStageBackdrop(), [])
  const { t } = useI18n()
  const timers = useTimerScope('DynamicGuideOverlay')
  const anchorId = resolveKnownAnchorId(bubble.anchorId)
  const [anchorElement, setAnchorElement] = useState<Nullable<HTMLElement>>(null)
  const [anchorRect, setAnchorRect] = useState<Nullable<SpotlightRect>>(null)
  const [anchorTimedOut, setAnchorTimedOut] = useState(false)
  const [bubbleSize, setBubbleSize] = useState<Nullable<BubbleSize>>(null)
  const [inputText, setInputText] = useState('')
  const [holeSettled, setHoleSettled] = useState(false)
  const bubbleRef = useRef<Nullable<HTMLDivElement>>(null)
  const submittingRef = useRef(false)

  /** 同一气泡一次只投递一个应答；失败后可由用户明确重试。 */
  const submitAnswer = useMemoizedFn(async (answer: DynamicGuideAnswer): Promise<void> => {
    if (submittingRef.current) return
    submittingRef.current = true
    try {
      await onAnswer(answer)
    } finally {
      submittingRef.current = false
    }
  })

  const isCentered = !anchorId || anchorTimedOut

  // 锚点解析：轮询等待；超时降级居中（不跳步，编排器决定后续）。
  useEffect(() => {
    if (!anchorId || anchorElement || anchorTimedOut) return

    const resolve = (): Nullable<HTMLElement> => {
      const element = findTourAnchorElement(anchorId)
      if (element) {
        setAnchorElement(element)
        element.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      }
      return element
    }

    if (resolve()) return

    let polls = 0
    const lease = timers.every(
      AnchorPollIntervalMs,
      () => {
        polls += 1
        if (resolve()) {
          lease.dispose()
          return
        }
        if (polls * AnchorPollIntervalMs >= AnchorPollTimeoutMs) {
          lease.dispose()
          setAnchorTimedOut(true)
        }
      },
      { label: 'dynamicGuide.anchorPoll' }
    )

    return () => lease.dispose()
  }, [anchorId, anchorElement, anchorTimedOut, timers])

  // 位置跟踪（与静态 tour 同一套观察者组合）。
  useEffect(() => {
    if (!anchorElement) return

    const measure = (): void => {
      if (!anchorElement.isConnected) {
        setAnchorElement(null)
        setAnchorRect(null)
        return
      }

      const rect = anchorElement.getBoundingClientRect()
      const next: SpotlightRect = {
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      }
      setAnchorRect((previous) => (isSameSpotlightRect(previous, next) ? previous : next))
    }

    measure()
    const resizeObserver = new ResizeObserver(measure)
    resizeObserver.observe(anchorElement)
    window.addEventListener('resize', measure)
    document.addEventListener('scroll', measure, { capture: true, passive: true })
    const lease = timers.every(300, measure, { label: 'dynamicGuide.rectTrack' })

    return () => {
      resizeObserver.disconnect()
      window.removeEventListener('resize', measure)
      document.removeEventListener('scroll', measure, { capture: true })
      lease.dispose()
    }
  }, [anchorElement, timers])

  const hasAnchorRect = !!anchorRect
  useLayoutEffect(() => {
    const element = bubbleRef.current
    if (!element) return

    setBubbleSize({ width: element.offsetWidth, height: element.offsetHeight })
  }, [bubbleId, isCentered, hasAnchorRect])

  // 入场光圈：孔先以外扩状态出现，下一拍收拢到目标实位。
  const hasAnchorRectForIris = !!anchorRect
  useEffect(() => {
    if (!hasAnchorRectForIris || holeSettled) return

    const lease = timers.after(30, () => setHoleSettled(true), { label: 'dynamicGuide.holeIris' })
    return () => lease.dispose()
  }, [hasAnchorRectForIris, holeSettled, timers])

  const spotlightRect: Nullable<SpotlightRect> =
    !isCentered && anchorRect
      ? {
          top: anchorRect.top - SpotlightPadding,
          left: anchorRect.left - SpotlightPadding,
          width: anchorRect.width + SpotlightPadding * 2,
          height: anchorRect.height + SpotlightPadding * 2,
        }
      : null

  // 锚定模式解析期间不遮挡（页面可能正被 navigate_page 切换）。
  if (!isCentered && !spotlightRect) return null

  const displaySpotlightRect =
    spotlightRect && !holeSettled
      ? inflateSpotlightRect(spotlightRect, HoleIrisInflatePx)
      : spotlightRect

  const bubblePosition =
    spotlightRect && bubbleSize
      ? computeBubblePosition(spotlightRect, bubbleSize, bubble.placement)
      : null

  const bubbleStyle: LooseOptional<CSSProperties> = isCentered
    ? undefined
    : {
        top: bubblePosition?.top ?? 0,
        left: bubblePosition?.left ?? 0,
        visibility: bubblePosition ? undefined : 'hidden',
      }
  const arrowStyle: LooseOptional<CSSProperties> = bubblePosition
    ? bubblePosition.side === 'top' || bubblePosition.side === 'bottom'
      ? { left: bubblePosition.arrowOffset }
      : { top: bubblePosition.arrowOffset }
    : undefined

  const options = bubble.options ?? []
  const submitInput = (): void => {
    const text = inputText.trim()
    if (text) void submitAnswer({ kind: 'input', text })
  }

  return createPortal(
    <div className={styles.root} data-dynamic-guide-bubble={bubbleId}>
      <div
        className={styles.scrim}
        style={{ clipPath: buildScrimClipPath(displaySpotlightRect, HoleRadiusPx) }}
      />

      <div className={styles.stageGlow} aria-hidden />

      {!!displaySpotlightRect && (
        <>
          <div
            className={styles.ring}
            style={{
              top: displaySpotlightRect.top,
              left: displaySpotlightRect.left,
              width: displaySpotlightRect.width,
              height: displaySpotlightRect.height,
            }}
          />
          {/* 动态气泡的应答全在文字层：孔只做视觉露出，盖片挡住孔内点击。 */}
          <div
            className={styles.holeCover}
            style={{
              top: displaySpotlightRect.top,
              left: displaySpotlightRect.left,
              width: displaySpotlightRect.width,
              height: displaySpotlightRect.height,
            }}
          />
        </>
      )}

      <div
        ref={bubbleRef}
        className={cx('caption', isCentered && 'captionCentered')}
        style={bubbleStyle}
        role="dialog"
        aria-label={bubble.title}
      >
        {!!bubblePosition && (
          <span
            className={cx('connector', ConnectorClassBySide[bubblePosition.side])}
            style={arrowStyle}
          />
        )}

        <div className={styles.badge}>{t('tour.guideBadge')}</div>

        <h3 className={styles.title}>{bubble.title}</h3>

        <p className={styles.body}>{bubble.body}</p>

        {!isEmpty(options) && (
          <div className={styles.optionList}>
            {options.map((option) => (
              <button
                key={option.id}
                type="button"
                className={styles.optionPill}
                onClick={() => {
                  void submitAnswer({ kind: 'option', optionId: option.id })
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}

        {!!bubble.allowInput && (
          <div className={styles.inputRow}>
            <input
              className={styles.inputField}
              value={inputText}
              placeholder={bubble.inputPlaceholder ?? t('tour.guideInputPlaceholder')}
              onChange={(event) => setInputText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) submitInput()
              }}
            />
            <button type="button" className={styles.ctaButton} onClick={submitInput}>
              {t('tour.guideInputSend')}
            </button>
          </div>
        )}

        <div className={styles.footer}>
          <button
            type="button"
            className={styles.ghostButton}
            onClick={() => {
              void submitAnswer({ kind: 'dismiss' })
            }}
          >
            {t('tour.guideDismiss')}
          </button>
          <span className={styles.footerSpacer} />
          {!!bubble.showNext && (
            <button
              type="button"
              className={styles.ctaButton}
              onClick={() => {
                void submitAnswer({ kind: 'next' })
              }}
            >
              {t('tour.guideNext')}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
