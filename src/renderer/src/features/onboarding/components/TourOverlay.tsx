/**
 * 引导遮罩层：压暗虚化的独立图层 + 真挖孔露出目标 + 浮字说明（无面板）。
 *
 * 分层（同一 portal 容器，DOM 顺序即层叠顺序）：
 * 1. scrim —— 压暗+高斯虚化整屏，目标处用 clip-path path 挖圆角孔（孔内画面清晰且
 *    点击直达应用）；同时承担事件拦截，视觉与命中共用一条路径；
 * 2. ring —— 贴孔沿的发光细环，交互步骤呼吸提示；非交互步骤加透明盖片挡住孔内点击；
 * 3. caption —— 文字直接浮在暗层上（徽标/标题/正文/动作错落入场），发光引导线指向目标。
 *
 * 组件按 step.id 重挂载（TourHost 传 key），锚点解析/推进防抖等内部状态天然复位。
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

import { useMemoizedFn, useTimerScope } from '@hooks/generic'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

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
import { findTourAnchorElement } from '../model/tourAnchors'
import type { TourStepDefinition } from '../model/tourTypes'

import { TourPluginOffer } from './TourPluginOffer'

import styles from '@/styles/features/onboarding/TourOverlay.module.css'

const cx = StyleUtils.bindCx(styles)

const AnchorPollIntervalMs = 150
const AnchorPollTimeoutMs = 8000
/** 每隔几次轮询催一次位置强制（锚点找不到多半是页面没导航到位）。 */
const LocationNudgePollCadence = 8
const DefaultSpotlightPadding = 6
const HoleRadiusPx = 10
/** 入场光圈收拢的外扩量。 */
const HoleIrisInflatePx = 42

interface TourOverlayProps {
  step: TourStepDefinition
  stepNumber: number
  totalSteps: number
  onAdvance: () => void
  onSkipTour: () => void
  onEnsureLocation: () => void
}

export function TourOverlay({
  step,
  stepNumber,
  totalSteps,
  onAdvance,
  onSkipTour,
  onEnsureLocation,
}: TourOverlayProps): Nullable<ReactElement> {
  // 舞台激活期间中和全应用 backdrop-filter 图层（vibrancy 侧边栏会逃出舞台模糊）。
  useEffect(() => acquireStageBackdrop(), [])
  const { t } = useI18n()
  const timers = useTimerScope('TourOverlay')
  const [anchorElement, setAnchorElement] = useState<Nullable<HTMLElement>>(null)
  const [anchorRect, setAnchorRect] = useState<Nullable<SpotlightRect>>(null)
  const [centerFallbackActive, setCenterFallbackActive] = useState(false)
  const [bubbleSize, setBubbleSize] = useState<Nullable<BubbleSize>>(null)
  const [holeSettled, setHoleSettled] = useState(false)
  const bubbleRef = useRef<Nullable<HTMLDivElement>>(null)
  const advancedRef = useRef(false)

  const isCentered = !step.anchorId || centerFallbackActive
  const isInteractive = step.advance.kind !== 'next'

  /** 双击/事件重复触发只推进一次；组件按 step 重挂载后自动复位。 */
  const advanceOnce = useMemoizedFn((): void => {
    if (advancedRef.current) return
    advancedRef.current = true
    onAdvance()
  })

  // 锚点解析：轮询等待元素出现；超时按 missingAnchor 降级或跳过该步。
  useEffect(() => {
    const anchorId = step.anchorId
    if (!anchorId || anchorElement || centerFallbackActive) return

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

        if (polls % LocationNudgePollCadence === 0) onEnsureLocation()

        if (polls * AnchorPollIntervalMs >= AnchorPollTimeoutMs) {
          lease.dispose()
          if (step.missingAnchor === 'center') {
            setCenterFallbackActive(true)
            return
          }
          advanceOnce()
        }
      },
      { label: 'tour.anchorPoll' }
    )

    return () => lease.dispose()
  }, [step, anchorElement, centerFallbackActive, timers, onEnsureLocation, advanceOnce])

  // 位置跟踪：观察者 + 慢速兜底轮询；元素脱挂即回到解析态重找。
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
    const lease = timers.every(300, measure, { label: 'tour.rectTrack' })

    return () => {
      resizeObserver.disconnect()
      window.removeEventListener('resize', measure)
      document.removeEventListener('scroll', measure, { capture: true })
      lease.dispose()
    }
  }, [anchorElement, timers])

  // anchor-click 推进：直接监听目标元素的冒泡 click，不拦截应用自身行为。
  useEffect(() => {
    if (step.advance.kind !== 'anchor-click' || !anchorElement) return

    const handleClick = (): void => advanceOnce()
    anchorElement.addEventListener('click', handleClick)
    return () => anchorElement.removeEventListener('click', handleClick)
  }, [step, anchorElement, advanceOnce])

  // 气泡实测尺寸（定位需要）。锚定模式下气泡随 spotlight 出现才挂载，
  // 所以「有无 anchorRect」必须进依赖，否则首测扑空后永远 hidden。
  const hasAnchorRect = !!anchorRect
  useLayoutEffect(() => {
    const bubble = bubbleRef.current
    if (!bubble) return

    setBubbleSize({ width: bubble.offsetWidth, height: bubble.offsetHeight })
  }, [step, isCentered, hasAnchorRect])

  // 入场光圈：孔先以外扩状态出现，下一拍收拢到目标实位（transition 插值）。
  const hasAnchorRectForIris = !!anchorRect
  useEffect(() => {
    if (!hasAnchorRectForIris || holeSettled) return

    const lease = timers.after(30, () => setHoleSettled(true), { label: 'tour.holeIris' })
    return () => lease.dispose()
  }, [hasAnchorRectForIris, holeSettled, timers])

  const padding = step.spotlightPadding ?? DefaultSpotlightPadding
  const spotlightRect: Nullable<SpotlightRect> =
    !isCentered && anchorRect
      ? {
          top: anchorRect.top - padding,
          left: anchorRect.left - padding,
          width: anchorRect.width + padding * 2,
          height: anchorRect.height + padding * 2,
        }
      : null

  // 解析期间不渲染任何遮挡（导航/懒加载完成后锚点会出现）。
  if (!isCentered && !spotlightRect) return null

  const displaySpotlightRect =
    spotlightRect && !holeSettled
      ? inflateSpotlightRect(spotlightRect, HoleIrisInflatePx)
      : spotlightRect

  const bubblePosition =
    spotlightRect && bubbleSize
      ? computeBubblePosition(spotlightRect, bubbleSize, step.placement)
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

  const hintText =
    step.advance.kind === 'anchor-click'
      ? t(step.hintKey ?? 'tour.interactionHint')
      : step.advance.kind === 'event'
        ? t(step.hintKey ?? 'tour.waitingHint')
        : null

  const ctaLabel = t(step.ctaKey ?? (stepNumber >= totalSteps ? 'tour.finishCta' : 'tour.next'))

  return createPortal(
    <div className={styles.root} data-tour-step={step.id}>
      <div
        className={styles.scrim}
        style={{ clipPath: buildScrimClipPath(displaySpotlightRect, HoleRadiusPx) }}
      />

      <div className={styles.stageGlow} aria-hidden />

      {!!displaySpotlightRect && (
        <div
          className={cx('ring', isInteractive && 'ringInteractive')}
          style={{
            top: displaySpotlightRect.top,
            left: displaySpotlightRect.left,
            width: displaySpotlightRect.width,
            height: displaySpotlightRect.height,
          }}
        />
      )}

      {/* 非交互步骤：孔只做视觉露出，透明盖片挡住孔内点击（防误触导航破坏流程）。 */}
      {!!spotlightRect && !isInteractive && (
        <div
          className={styles.holeCover}
          style={{
            top: spotlightRect.top,
            left: spotlightRect.left,
            width: spotlightRect.width,
            height: spotlightRect.height,
          }}
        />
      )}

      <div
        ref={bubbleRef}
        className={cx('caption', isCentered && 'captionCentered')}
        style={bubbleStyle}
        role="dialog"
        aria-label={t(step.titleKey)}
      >
        {!!bubblePosition && (
          <span
            className={cx('connector', ConnectorClassBySide[bubblePosition.side])}
            style={arrowStyle}
          />
        )}

        <span className={styles.ghostNumber} aria-hidden>
          {String(stepNumber).padStart(2, '0')}
        </span>

        <div className={styles.badge}>
          {t('tour.stepCounter', { current: stepNumber, total: totalSteps })}
        </div>

        <h3 className={styles.title}>{t(step.titleKey)}</h3>

        <p className={styles.body}>{t(step.bodyKey)}</p>

        {step.content === 'plugin-offer' && <TourPluginOffer onAutoAdvance={advanceOnce} />}

        {!!hintText && (
          <div className={styles.hint}>
            <span className={styles.hintDot} aria-hidden />
            {hintText}
          </div>
        )}

        <div className={styles.footer}>
          <button type="button" className={styles.ghostButton} onClick={onSkipTour}>
            {t('tour.skip')}
          </button>
          <span className={styles.footerSpacer} />
          {!!step.allowSkipStep && (
            <button type="button" className={styles.ghostButton} onClick={advanceOnce}>
              {t('tour.skipStep')}
            </button>
          )}
          {step.advance.kind === 'next' && (
            <button type="button" className={styles.ctaButton} onClick={advanceOnce}>
              {ctaLabel}
            </button>
          )}
        </div>

        <div className={styles.dots} aria-hidden>
          {Array.from({ length: totalSteps }, (_, index) => (
            <span
              key={index}
              className={cx(
                'dot',
                index < stepNumber - 1 && 'dotDone',
                index === stepNumber - 1 && 'dotCurrent'
              )}
            />
          ))}
        </div>
      </div>
    </div>,
    document.body
  )
}
