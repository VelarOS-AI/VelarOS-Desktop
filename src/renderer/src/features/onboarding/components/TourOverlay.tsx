/**
 * 引导遮罩层：压暗虚化的独立图层 + 真挖孔露出目标 + 浮字说明（无面板）。
 *
 * 分层（同一 portal 容器，DOM 顺序即层叠顺序）：
 * 1. scrim —— 压暗+高斯虚化整屏，目标处用 clip-path path 挖圆角孔（孔内画面清晰且
 *    点击直达应用）；同时承担事件拦截，视觉与命中共用一条路径；
 * 2. ring —— 贴孔沿的发光细环；所有高亮目标都可直接操作；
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
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'
import { useMemoizedFn } from 'ahooks'

import { StyleUtils } from '@velaros-ai/ui'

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
  unionSpotlightRects,
} from '../model/bubbleGeometry'
import { acquireStageBackdrop } from '../model/stageBackdropLock'
import { findTourAnchorElement, getTourAnchorScrollBlock } from '../model/tourAnchors'
import type { TourStageDefinition, TourStepDefinition } from '../model/tourTypes'
import { resolveTourWelcomeTitle } from '../model/tourWelcome'

import styles from '@/styles/features/TourOverlay.module.css'

const cx = StyleUtils.bindCx(styles)

const AnchorPollIntervalMs = 150
const AnchorPollTimeoutMs = 8000
/** 每隔几次轮询催一次位置强制（锚点找不到多半是页面没导航到位）。 */
const LocationNudgePollCadence = 8
const DefaultSpotlightPadding = 6
const HoleRadiusPx = 10
/** 入场光圈收拢的外扩量。 */
const HoleIrisInflatePx = 42
/** 长引导不逐项画分段，避免几十个短线形成视觉噪音。 */
const SegmentedProgressLimit = 12
const AnchorViewportMarginPx = 24

function measureAnchorElement(element: HTMLElement): SpotlightRect {
  const baseRect = element.getBoundingClientRect()
  const toSpotlightRect = (rect: DOMRect): SpotlightRect => ({
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
  })
  const ownRect = toSpotlightRect(baseRect)
  const renderedAnchorRect =
    unionSpotlightRects([ownRect]) ??
    unionSpotlightRects(
      Array.from(element.querySelectorAll<HTMLElement>('*')).map((child) =>
        toSpotlightRect(child.getBoundingClientRect())
      )
    ) ??
    ownRect
  const includeMenuPanels = element.dataset.tourIncludeMenuPanels
  if (!includeMenuPanels) return renderedAnchorRect

  const menuPanels =
    includeMenuPanels === 'workspace-dock'
      ? Array.from(document.querySelectorAll<HTMLElement>('[data-tour-workspace-dock-menu]'))
      : Array.from(
          element
            .closest('.velar-cascading-menu-grid')
            ?.querySelectorAll<HTMLElement>('.velar-cascading-menu-submenu-panel') ?? []
        )
  const panelRects = [
    renderedAnchorRect,
    ...menuPanels
      .map((panel) => panel.getBoundingClientRect())
      .filter((rect) => rect.width > 0 && rect.height > 0),
  ]
  const left = Math.min(...panelRects.map((rect) => rect.left))
  const top = Math.min(...panelRects.map((rect) => rect.top))
  const right = Math.max(...panelRects.map((rect) => rect.left + rect.width))
  const bottom = Math.max(...panelRects.map((rect) => rect.top + rect.height))

  return { top, left, width: right - left, height: bottom - top }
}

function isSpotlightInsideViewport(rect: SpotlightRect): boolean {
  return (
    rect.top >= AnchorViewportMarginPx &&
    rect.top + rect.height <= window.innerHeight - AnchorViewportMarginPx
  )
}

interface InitialAnchorSnapshot {
  element: Nullable<HTMLElement>
  rect: Nullable<SpotlightRect>
}

/**
 * 步骤切换时在首次 render 就拿到已存在的锚点，避免等 useEffect 的空白帧。
 * 懒加载锚点仍会走后面的轮询。
 */
function resolveInitialAnchor(anchorId: TourStepDefinition['anchorId']): InitialAnchorSnapshot {
  if (!anchorId) return { element: null, rect: null }
  const element = findTourAnchorElement(anchorId)
  return element ? { element, rect: measureAnchorElement(element) } : { element: null, rect: null }
}

interface TourOverlayProps {
  step: TourStepDefinition
  stepNumber: number
  totalSteps: number
  accountDisplayName?: string
  stages: readonly TourStageDefinition[]
  activeStageId: Nullable<string>
  visitedStageIds: readonly string[]
  onAdvance: () => void
  onRetreat: () => void
  onSkipTour: () => void
  onSelectStage: (stageId: string) => void
  onLeaveStage: () => void
  onEnsureLocation: () => void
}

export function TourOverlay({
  step,
  stepNumber,
  totalSteps,
  accountDisplayName,
  stages,
  activeStageId,
  visitedStageIds,
  onAdvance,
  onRetreat,
  onSkipTour,
  onSelectStage,
  onLeaveStage,
  onEnsureLocation,
}: TourOverlayProps): Nullable<ReactElement> {
  // 舞台激活期间中和全应用 backdrop-filter 图层（vibrancy 侧边栏会逃出舞台模糊）。
  useLayoutEffect(() => acquireStageBackdrop(), [])
  const { t } = useI18n()
  const timers = useTimerScope('TourOverlay')
  const [initialAnchor] = useState(() => resolveInitialAnchor(step.anchorId))
  const [anchorElement, setAnchorElement] = useState<Nullable<HTMLElement>>(initialAnchor.element)
  const [anchorRect, setAnchorRect] = useState<Nullable<SpotlightRect>>(initialAnchor.rect)
  const [centerFallbackActive, setCenterFallbackActive] = useState(false)
  const [bubbleSize, setBubbleSize] = useState<Nullable<BubbleSize>>(null)
  const [holeSettled, setHoleSettled] = useState(false)
  const bubbleRef = useRef<Nullable<HTMLDivElement>>(null)
  const advancedRef = useRef(false)
  const skippedRef = useRef(false)
  const layoutScrollCorrectedRef = useRef(false)
  const stepTitle =
    step.id === 'welcome' ? resolveTourWelcomeTitle(t, accountDisplayName) : t(step.titleKey)
  const isStageMenu = !!step.stageMenu
  const activeStage = activeStageId ? stages.find((stage) => stage.id === activeStageId) : undefined
  const activeStageStepIndex = activeStage?.stepIds.indexOf(step.id) ?? -1
  const isLastStageStep = !!activeStage && activeStageStepIndex === activeStage.stepIds.length - 1
  const showPrevious = activeStage ? activeStageStepIndex > 0 : stepNumber > 1
  const displayStepNumber = activeStage ? activeStageStepIndex + 1 : stepNumber
  const displayTotalSteps = activeStage ? activeStage.stepIds.length : totalSteps
  const showStepProgress = stages.length === 0 || !!activeStage
  const anchorScrollBlock = step.anchorId ? getTourAnchorScrollBlock(step.anchorId) : 'nearest'

  // 步骤标记在锚点测量前同步切换，供页面按当前步骤稳定暴露目标元素。
  useLayoutEffect(() => {
    layoutScrollCorrectedRef.current = false
    document.documentElement.dataset.tourStep = step.id
    return () => {
      if (document.documentElement.dataset.tourStep === step.id)
        delete document.documentElement.dataset.tourStep
    }
  }, [step.id])

  const isCentered = !step.anchorId || centerFallbackActive
  const isInteractive = !isCentered

  /** 双击/事件重复触发只推进一次；组件按 step 重挂载后自动复位。 */
  const advanceOnce = useMemoizedFn((): void => {
    if (advancedRef.current) return
    advancedRef.current = true
    onAdvance()
  })

  /** 与推进共用锁，避免快速连点跨过多个步骤。 */
  const retreatOnce = useMemoizedFn((): void => {
    if (advancedRef.current) return
    advancedRef.current = true
    onRetreat()
  })

  const skipOnce = useMemoizedFn((): void => {
    if (skippedRef.current) return
    skippedRef.current = true
    onSkipTour()
  })

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.repeat) return
      event.preventDefault()
      event.stopPropagation()
      skipOnce()
    }
    window.addEventListener('keydown', handleEscape, { capture: true })
    return () => window.removeEventListener('keydown', handleEscape, { capture: true })
  }, [skipOnce])

  // 锚点解析：轮询等待元素出现；超时按 missingAnchor 降级或跳过该步。
  useEffect(() => {
    const anchorId = step.anchorId
    if (!anchorId || anchorElement || centerFallbackActive) return

    const resolve = (): Nullable<HTMLElement> => {
      const element = findTourAnchorElement(anchorId)
      if (element) {
        setAnchorElement(element)
        element.scrollIntoView({ block: anchorScrollBlock, inline: 'nearest', behavior: 'auto' })
      }
      return element
    }

    if (resolve()) return

    const observer = new MutationObserver(() => {
      resolve()
    })
    observer.observe(document.body, { childList: true, subtree: true })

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

    return () => {
      observer.disconnect()
      lease.dispose()
    }
  }, [
    step,
    anchorElement,
    centerFallbackActive,
    timers,
    onEnsureLocation,
    advanceOnce,
    anchorScrollBlock,
  ])

  // 首帧同步解析到的锚点不会经过上面的轮询；这里统一完成初次滚动。
  // 账户页还会在异步资料完成后改变高度，位置跟踪会在它再次掉出视口时补一次校正。
  useEffect(() => {
    if (!anchorElement) return
    anchorElement.scrollIntoView({
      block: anchorScrollBlock,
      inline: 'nearest',
      behavior: 'auto',
    })
  }, [anchorElement, anchorScrollBlock])

  // 位置跟踪：观察者 + 慢速兜底轮询；元素脱挂即回到解析态重找。
  useEffect(() => {
    if (!anchorElement) return

    const measure = (): void => {
      if (!anchorElement.isConnected) {
        setAnchorElement(null)
        setAnchorRect(null)
        return
      }

      let next = measureAnchorElement(anchorElement)
      if (
        anchorScrollBlock === 'center' &&
        !layoutScrollCorrectedRef.current &&
        !isSpotlightInsideViewport(next)
      ) {
        layoutScrollCorrectedRef.current = true
        anchorElement.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' })
        next = measureAnchorElement(anchorElement)
      }
      setAnchorRect((previous) => (isSameSpotlightRect(previous, next) ? previous : next))
    }

    measure()
    const resizeObserver = new ResizeObserver(measure)
    resizeObserver.observe(anchorElement)
    const menuObserver = anchorElement.dataset.tourIncludeMenuPanels
      ? new MutationObserver(measure)
      : null
    menuObserver?.observe(document.body, { childList: true, subtree: true })
    window.addEventListener('resize', measure)
    document.addEventListener('scroll', measure, { capture: true, passive: true })
    const lease = timers.every(300, measure, { label: 'tour.rectTrack' })

    return () => {
      resizeObserver.disconnect()
      menuObserver?.disconnect()
      window.removeEventListener('resize', measure)
      document.removeEventListener('scroll', measure, { capture: true })
      lease.dispose()
    }
  }, [anchorElement, timers, anchorScrollBlock])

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

  const hintText = centerFallbackActive ? t('tour.anchorUnavailableHint') : null

  const ctaLabel = isLastStageStep
    ? t('tour.returnToStageMenu')
    : t(step.ctaKey ?? (stepNumber >= totalSteps ? 'tour.finishCta' : 'tour.next'))
  const useContinuousProgress = displayTotalSteps > SegmentedProgressLimit
  const progressPercent = Math.min(100, Math.max(0, (displayStepNumber / displayTotalSteps) * 100))

  const handleNext = (): void => {
    advanceOnce()
  }

  const handlePrevious = (): void => {
    retreatOnce()
  }

  return createPortal(
    <div
      className={styles.root}
      data-tour-step={step.id}
      data-tour-first-step={stepNumber === 1 ? 'true' : undefined}
    >
      <div
        className={cx('scrim', 'staticScrim')}
        style={{ clipPath: buildScrimClipPath(displaySpotlightRect, HoleRadiusPx) }}
      />

      <div className={cx('stageGlow', 'staticStageGlow')} aria-hidden />

      <button
        type="button"
        className={styles.closeButton}
        data-tour-voice-action="exit"
        title={t('tour.close')}
        aria-label={t('tour.close')}
        onClick={skipOnce}
      >
        <XIcon size={18} />
      </button>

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

      <div
        ref={bubbleRef}
        className={cx(
          'caption',
          isCentered && 'captionCentered',
          isStageMenu && 'captionStageMenu'
        )}
        style={bubbleStyle}
        role="dialog"
        aria-label={stepTitle}
      >
        {!!bubblePosition && (
          <span
            className={cx('connector', ConnectorClassBySide[bubblePosition.side])}
            style={arrowStyle}
          />
        )}

        <span className={styles.ghostNumber} aria-hidden>
          {String(displayStepNumber).padStart(2, '0')}
        </span>

        {!isStageMenu && showStepProgress && (
          <div className={styles.badge}>
            {t('tour.stepCounter', {
              current: displayStepNumber,
              total: displayTotalSteps,
            })}
          </div>
        )}

        <h3 className={styles.title}>{stepTitle}</h3>

        <p className={styles.body}>{t(step.bodyKey)}</p>

        {isStageMenu && (
          <div className={styles.stageList}>
            {stages.map((stage) => {
              const visited = visitedStageIds.includes(stage.id)
              return (
                <button
                  key={stage.id}
                  type="button"
                  className={styles.stageCard}
                  onClick={() => onSelectStage(stage.id)}
                >
                  <span className={styles.stageCardText}>
                    <strong>{t(stage.titleKey)}</strong>
                    <span>{t(stage.bodyKey)}</span>
                  </span>
                  {visited ? (
                    <span className={styles.stageVisited}>
                      <CheckIcon size={14} weight="bold" />
                      {t('tour.stageVisited')}
                    </span>
                  ) : (
                    <span className={styles.stageEnter}>{t('tour.stageEnter')}</span>
                  )}
                </button>
              )
            })}
          </div>
        )}

        {!!hintText && (
          <div className={styles.hint}>
            <span className={styles.hintDot} aria-hidden />
            {hintText}
          </div>
        )}

        <div className={styles.footer}>
          {!isStageMenu && !isLastStageStep && (
            <button
              type="button"
              className={styles.ghostButton}
              data-tour-voice-action={activeStage ? 'stage-menu' : 'exit'}
              onClick={activeStage ? onLeaveStage : skipOnce}
            >
              {activeStage ? t('tour.returnToStageMenu') : t('tour.skip')}
            </button>
          )}
          <span className={styles.footerSpacer} />
          {!isStageMenu && showPrevious && (
            <button
              type="button"
              className={styles.ghostButton}
              data-tour-voice-action="previous"
              onClick={handlePrevious}
            >
              {t('tour.previous')}
            </button>
          )}
          <button
            type="button"
            className={cx('ctaButton', isStageMenu && 'stageMenuSkipButton')}
            data-tour-voice-action={isStageMenu ? 'exit' : 'next'}
            onClick={isStageMenu ? skipOnce : handleNext}
          >
            {isStageMenu ? t('tour.skip') : centerFallbackActive ? t('tour.next') : ctaLabel}
          </button>
        </div>

        {showStepProgress && !isStageMenu && (
          <div className={styles.dots} aria-hidden>
            {useContinuousProgress ? (
              <span className={styles.progressTrack}>
                <span className={styles.progressFill} style={{ width: `${progressPercent}%` }} />
              </span>
            ) : (
              Array.from({ length: displayTotalSteps }, (_, index) => (
                <span
                  key={index}
                  className={cx(
                    'dot',
                    index < displayStepNumber - 1 && 'dotDone',
                    index === displayStepNumber - 1 && 'dotCurrent'
                  )}
                />
              ))
            )}
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}
