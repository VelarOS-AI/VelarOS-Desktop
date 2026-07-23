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
import {
  ArrowsLeftRightIcon,
  BookOpenTextIcon,
  FileCodeIcon,
  FileTextIcon,
  FolderOpenIcon,
  ListChecksIcon,
  MagnifyingGlassIcon,
  MicrophoneStageIcon,
  NewspaperIcon,
  NotePencilIcon,
  ShieldCheckIcon,
  TerminalWindowIcon,
  TreeStructureIcon,
  XIcon,
} from '@phosphor-icons/react'

import { isPresent } from '@velaros/core'

import { useMemoizedFn, useTimerScope } from '@hooks/generic'
import { requestInsertChatDraft } from '@utils/chat/chatDraftInsertion.utils'
import { requestActivateChatPromptFeature } from '@utils/chat/chatPromptFeatureActivation.utils'
import { AutoScrollSuspendEventName } from '@utils/dom/scrollBehavior.utils'
import {
  dispatchOnboardingBrowserPageChoiceSelected,
  dispatchOnboardingCloseComposerMenus,
  dispatchOnboardingCloseSidebarSessionSearch,
  dispatchOnboardingCloseWorkspaceDockMenus,
  dispatchOnboardingStopBrowserElementPicker,
} from '@utils/onboarding/onboardingInteractionEvents'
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
  unionSpotlightRects,
} from '../model/bubbleGeometry'
import { acquireStageBackdrop } from '../model/stageBackdropLock'
import { findTourAnchorElement, findTourScrollTargetElement } from '../model/tourAnchors'
import {
  goToTourStep,
  selectTourBranch,
  selectTourOptionalFeatures,
  tourStore,
} from '../model/tourController'
import {
  resolveTourTopicChoices,
  resolveTourTopicPromptEnhancement,
} from '../model/tourTopicPrompt'
import type {
  TourStepDefinition,
  TourTopicChoiceDefinition,
  TourTopicChoiceIcon,
} from '../model/tourTypes'
import { resolveTourWelcomeTitle } from '../model/tourWelcome'

import { TourOnboardingProfile, TourThemeChoice } from './TourOnboardingSetup'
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
/** 长引导不逐项画分段，避免几十个短线形成视觉噪音。 */
const SegmentedProgressLimit = 12

function TopicChoiceIcon({ icon }: { icon: TourTopicChoiceIcon }): ReactElement {
  const props = { size: 20, weight: 'regular' as const, 'aria-hidden': true }
  switch (icon) {
    case 'book':
      return <BookOpenTextIcon {...props} />
    case 'compare':
      return <ArrowsLeftRightIcon {...props} />
    case 'file-code':
      return <FileCodeIcon {...props} />
    case 'file-text':
      return <FileTextIcon {...props} />
    case 'folder':
      return <FolderOpenIcon {...props} />
    case 'list-checks':
      return <ListChecksIcon {...props} />
    case 'news':
      return <NewspaperIcon {...props} />
    case 'pencil':
      return <NotePencilIcon {...props} />
    case 'search':
      return <MagnifyingGlassIcon {...props} />
    case 'shield-check':
      return <ShieldCheckIcon {...props} />
    case 'terminal':
      return <TerminalWindowIcon {...props} />
    case 'tree':
      return <TreeStructureIcon {...props} />
  }
}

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

function normalizeWheelDelta(delta: number, mode: number, pageSize: number): number {
  if (mode === WheelEvent.DOM_DELTA_LINE) return delta * 16
  if (mode === WheelEvent.DOM_DELTA_PAGE) return delta * pageSize
  return delta
}

interface TourOverlayProps {
  step: TourStepDefinition
  stepNumber: number
  totalSteps: number
  accountDisplayName?: string
  onAdvance: () => void
  onSkipStep?: (targetStepId?: string) => void
  onRetreat: () => void
  onSkipTour: () => void
  onEnsureLocation: () => void
  onStartVoiceGuide?: () => Promise<boolean>
  onProjectSurfaceChoice?: (choice: 'current' | 'workbench') => void
  onChatFollowupChoice?: (choice: 'continue' | 'next', targetStepId?: string) => void
}

export function TourOverlay({
  step,
  stepNumber,
  totalSteps,
  accountDisplayName,
  onAdvance,
  onSkipStep,
  onRetreat,
  onSkipTour,
  onEnsureLocation,
  onStartVoiceGuide,
  onProjectSurfaceChoice,
  onChatFollowupChoice,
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
  const voiceStartingRef = useRef(false)
  const topicInsertGenerationRef = useRef(0)
  const stepTitle =
    step.id === 'welcome' ? resolveTourWelcomeTitle(t, accountDisplayName) : t(step.titleKey)

  // 步骤标记必须在浏览器重算悬浮命中前同步切换。否则从「+」进入弹出菜单时，
  // 旧步骤的 mouseleave 会先关掉菜单，新步骤锚点随即脱挂，造成遮罩退出和闪烁循环。
  useLayoutEffect(() => {
    if (step.closeComposerMenusOnEnter) dispatchOnboardingCloseComposerMenus()
    document.documentElement.dataset.tourStep = step.id
    if (step.lockComposerSend) document.documentElement.dataset.tourComposerSendLocked = 'true'
    else delete document.documentElement.dataset.tourComposerSendLocked
    if (step.composerMenuLock)
      document.documentElement.dataset.tourComposerMenuLock = step.composerMenuLock
    else delete document.documentElement.dataset.tourComposerMenuLock
    return () => {
      if (document.documentElement.dataset.tourStep === step.id) {
        delete document.documentElement.dataset.tourStep
        delete document.documentElement.dataset.tourComposerSendLocked
        delete document.documentElement.dataset.tourComposerMenuLock
      }
    }
  }, [step.closeComposerMenusOnEnter, step.composerMenuLock, step.id, step.lockComposerSend])

  useEffect(() => {
    if (!step.closeSidebarSessionSearchOnExit) return
    return () => dispatchOnboardingCloseSidebarSessionSearch()
  }, [step.closeSidebarSessionSearchOnExit])

  const isCentered = !step.anchorId || centerFallbackActive
  const isInteractive = !isCentered

  /** 双击/事件重复触发只推进一次；组件按 step 重挂载后自动复位。 */
  const advanceOnce = useMemoizedFn((): void => {
    if (advancedRef.current) return
    advancedRef.current = true
    if (step.closeComposerMenusOnAdvance) dispatchOnboardingCloseComposerMenus()
    if (step.closeWorkspaceMenusOnAdvance) dispatchOnboardingCloseWorkspaceDockMenus()
    if (step.closeBrowserElementPickerOnAdvance) dispatchOnboardingStopBrowserElementPicker()
    if (step.advanceTargetStepId) {
      goToTourStep(step.advanceTargetStepId)
      return
    }
    onAdvance()
  })

  /** 与推进共用锁，避免快速连点跨过多个步骤。 */
  const retreatOnce = useMemoizedFn((): void => {
    if (advancedRef.current) return
    advancedRef.current = true
    if (step.closeBrowserElementPickerOnAdvance) dispatchOnboardingStopBrowserElementPicker()
    onRetreat()
  })

  const skipStepOnce = useMemoizedFn((targetStepId?: string): void => {
    if (advancedRef.current) return
    advancedRef.current = true
    if (step.closeComposerMenusOnAdvance) dispatchOnboardingCloseComposerMenus()
    if (step.closeWorkspaceMenusOnAdvance) dispatchOnboardingCloseWorkspaceDockMenus()
    if (step.closeBrowserElementPickerOnAdvance) dispatchOnboardingStopBrowserElementPicker()
    if (onSkipStep) {
      onSkipStep(targetStepId)
      return
    }
    onAdvance()
  })

  const skipOnce = useMemoizedFn((): void => {
    if (skippedRef.current) return
    skippedRef.current = true
    if (step.closeBrowserElementPickerOnAdvance) dispatchOnboardingStopBrowserElementPicker()
    onSkipTour()
  })

  const startVoiceGuideOnce = useMemoizedFn(async (): Promise<void> => {
    if (voiceStartingRef.current || !onStartVoiceGuide) return
    voiceStartingRef.current = true
    try {
      await onStartVoiceGuide()
    } finally {
      voiceStartingRef.current = false
    }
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
        element.scrollIntoView({ block: 'nearest', behavior: 'auto' })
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

        if (polls * AnchorPollIntervalMs >= (step.anchorTimeoutMs ?? AnchorPollTimeoutMs)) {
          lease.dispose()
          if (step.missingAnchor === 'center') {
            setCenterFallbackActive(true)
            return
          }
          skipStepOnce(step.skipTargetStepId)
        }
      },
      { label: 'tour.anchorPoll' }
    )

    return () => {
      observer.disconnect()
      lease.dispose()
    }
  }, [step, anchorElement, centerFallbackActive, timers, onEnsureLocation, skipStepOnce])

  // 位置跟踪：观察者 + 慢速兜底轮询；元素脱挂即回到解析态重找。
  useEffect(() => {
    if (!anchorElement) return

    const measure = (): void => {
      if (!anchorElement.isConnected) {
        setAnchorElement(null)
        setAnchorRect(null)
        return
      }

      const next = measureAnchorElement(anchorElement)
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
  }, [anchorElement, timers])

  // 遮罩说明可能盖在聊天区上方；回答生成和自由追问时，无论鼠标停在孔内还是说明文字上，
  // 滚轮都应控制真实消息列表，不能被 scrim 吃掉。
  useEffect(() => {
    const scrollTargetAnchorId = step.scrollTargetAnchorId
    if (!scrollTargetAnchorId) return

    const handleWheel = (event: WheelEvent): void => {
      const scrollTarget = findTourScrollTargetElement(scrollTargetAnchorId)
      if (!scrollTarget) return

      const left = normalizeWheelDelta(event.deltaX, event.deltaMode, scrollTarget.clientWidth)
      const top = normalizeWheelDelta(event.deltaY, event.deltaMode, scrollTarget.clientHeight)
      if (left === 0 && top === 0) return

      // 鼠标可能停在说明气泡或 scrim 上，真实消息列表收不到原始 wheel。先显式解除
      // 流式回答的贴底跟随，否则本次 scrollBy 会被下一次内容增长立刻拉回底部。
      if (top < 0) {
        scrollTarget.dispatchEvent(new Event(AutoScrollSuspendEventName, { bubbles: true }))
      }

      event.preventDefault()
      scrollTarget.scrollBy({
        left,
        top,
        behavior: 'auto',
      })
    }

    window.addEventListener('wheel', handleWheel, { capture: true, passive: false })
    return () => window.removeEventListener('wheel', handleWheel, { capture: true })
  }, [step.scrollTargetAnchorId])

  // anchor-click 推进：等真实控件自己的 React click 完成后再切步，确保菜单/页面先挂载。
  useEffect(() => {
    if (step.advance.kind !== 'anchor-click' || !anchorElement) return

    const handleClick = (): void => {
      timers.after(0, advanceOnce, { label: 'tour.anchorClickAdvance' })
    }
    anchorElement.addEventListener('click', handleClick)
    return () => anchorElement.removeEventListener('click', handleClick)
  }, [step, anchorElement, advanceOnce, timers])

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

  const hintText = centerFallbackActive
    ? t('tour.anchorUnavailableHint')
    : step.advance.kind === 'anchor-click'
      ? t(step.hintKey ?? 'tour.interactionHint')
      : step.advance.kind === 'event'
        ? t(step.hintKey ?? 'tour.waitingHint')
        : null

  const ctaLabel = t(step.ctaKey ?? (stepNumber >= totalSteps ? 'tour.finishCta' : 'tour.next'))
  const topicChoices = resolveTourTopicChoices(step, tourStore.getState().branchSelections)
  const canAdvanceWithButton =
    step.advance.kind === 'next' || !!step.showAdvanceButton || centerFallbackActive
  const canStartVoiceGuide = !!step.voiceGuideCtaKey && !!onStartVoiceGuide
  const useContinuousProgress = totalSteps > SegmentedProgressLimit
  const progressPercent = Math.min(100, Math.max(0, (stepNumber / totalSteps) * 100))

  const handleNext = (): void => {
    if (centerFallbackActive)
      for (const branch of step.fallbackBranches ?? []) selectTourBranch(branch.group, branch.value)
    if (centerFallbackActive && step.skipTargetStepId) {
      skipStepOnce(step.skipTargetStepId)
      return
    }
    advanceOnce()
  }

  const handlePrevious = (): void => {
    // 临时菜单不属于可恢复页面；先收起再返回“重新打开”步骤。
    dispatchOnboardingCloseComposerMenus()
    dispatchOnboardingCloseWorkspaceDockMenus()
    retreatOnce()
  }

  const chooseTopic = (choice: TourTopicChoiceDefinition): void => {
    const promptEnhancement = resolveTourTopicPromptEnhancement(
      choice,
      tourStore.getState().optionalFeatures
    )
    const basePrompt = t(choice.promptKey)
    const prompt = promptEnhancement
      ? `${basePrompt}\n\n${t(promptEnhancement.instructionKey)}`
      : basePrompt

    if (isPresent(choice.browserAddress)) {
      dispatchOnboardingBrowserPageChoiceSelected({
        address: choice.browserAddress,
        prompt,
      })
      advanceOnce()
      return
    }

    const generation = topicInsertGenerationRef.current + 1
    topicInsertGenerationRef.current = generation
    let featureActivated = !promptEnhancement
    let draftInserted = false
    const insert = (): void => {
      if (topicInsertGenerationRef.current !== generation) return
      if (!featureActivated && promptEnhancement) {
        featureActivated = requestActivateChatPromptFeature(promptEnhancement.feature)
      }
      if (!draftInserted) draftInserted = requestInsertChatDraft(prompt, { replace: true })
      if (featureActivated && draftInserted) {
        advanceOnce()
        return
      }
      // 输入框还在跨页/会话重挂载时留在选题步，绝不带着空草稿进入发送步。
      timers.after(200, insert, { label: 'tour.topicDraftRetry' })
    }
    insert()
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
        className={cx('caption', isCentered && 'captionCentered')}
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
          {String(stepNumber).padStart(2, '0')}
        </span>

        <div className={styles.badge}>
          {t('tour.stepCounter', { current: stepNumber, total: totalSteps })}
        </div>

        <h3 className={styles.title}>{stepTitle}</h3>

        <p className={styles.body}>{t(step.bodyKey)}</p>

        {step.content === 'theme-choice' && <TourThemeChoice />}

        {step.content === 'onboarding-profile' && (
          <TourOnboardingProfile
            onComplete={(profile) => {
              selectTourOptionalFeatures(profile.featureInterests)
              advanceOnce()
            }}
          />
        )}

        {step.content === 'plugin-offer' && <TourPluginOffer />}

        {step.content === 'project-surface-choice' && !!onProjectSurfaceChoice && (
          <div className={styles.choiceGrid}>
            <button
              type="button"
              className={styles.choiceButton}
              data-tour-voice-option={t('tour.projectContinueCurrent')}
              onClick={() => onProjectSurfaceChoice('current')}
            >
              <strong>{t('tour.projectContinueCurrent')}</strong>
              <span>{t('tour.projectContinueCurrentHint')}</span>
            </button>
            <button
              type="button"
              className={styles.choiceButton}
              data-tour-voice-option={t('tour.projectOpenWorkbench')}
              onClick={() => onProjectSurfaceChoice('workbench')}
            >
              <strong>{t('tour.projectOpenWorkbench')}</strong>
              <span>{t('tour.projectOpenWorkbenchHint')}</span>
            </button>
          </div>
        )}

        {step.content === 'topic-choice' && !!topicChoices.length && (
          <div
            className={cx('choiceGrid', 'topicChoiceGrid')}
            data-workspace={step.topicChoiceWorkspace}
          >
            {topicChoices.map((choice, index) => (
              <button
                key={choice.promptKey}
                type="button"
                className={cx('choiceButton', 'topicChoiceButton')}
                data-tour-voice-option={t(choice.labelKey)}
                onClick={() => chooseTopic(choice)}
              >
                <span className={styles.topicChoiceMeta} aria-hidden>
                  <span className={styles.topicChoiceIcon}>
                    <TopicChoiceIcon icon={choice.icon} />
                  </span>
                  <span className={styles.topicChoiceIndex}>
                    {String(index + 1).padStart(2, '0')}
                  </span>
                </span>
                <strong>{t(choice.labelKey)}</strong>
              </button>
            ))}
          </div>
        )}

        {step.content === 'chat-followup-choice' && (
          <div className={styles.choiceGrid}>
            <button
              type="button"
              className={styles.choiceButton}
              data-tour-voice-option={t('tour.chatContinueAsking')}
              onClick={() => {
                requestInsertChatDraft('', { replace: true })
                onChatFollowupChoice?.('continue', step.followupTargetStepId)
              }}
            >
              <strong>{t('tour.chatContinueAsking')}</strong>
              <span>{t('tour.chatContinueAskingHint')}</span>
            </button>
            <button
              type="button"
              className={styles.choiceButton}
              data-tour-voice-option={t('tour.chatContinueTour')}
              onClick={() => onChatFollowupChoice?.('next', step.followupNextStepId)}
            >
              <strong>{t('tour.chatContinueTour')}</strong>
              <span>{t('tour.chatContinueTourHint')}</span>
            </button>
          </div>
        )}

        {!!hintText && (
          <div className={styles.hint}>
            <span className={styles.hintDot} aria-hidden />
            {hintText}
          </div>
        )}

        <div className={styles.footer}>
          <button
            type="button"
            className={styles.ghostButton}
            data-tour-voice-action="exit"
            onClick={skipOnce}
          >
            {t('tour.skip')}
          </button>
          <span className={styles.footerSpacer} />
          {stepNumber > 1 && (
            <button
              type="button"
              className={styles.ghostButton}
              data-tour-voice-action="previous"
              onClick={handlePrevious}
            >
              {t('tour.previous')}
            </button>
          )}
          {!!step.allowSkipStep && !centerFallbackActive && (
            <button
              type="button"
              className={styles.ghostButton}
              data-tour-voice-action="skip-step"
              onClick={() => skipStepOnce(step.skipTargetStepId)}
            >
              {t('tour.skipStep')}
            </button>
          )}
          {canAdvanceWithButton && (
            <button
              type="button"
              className={canStartVoiceGuide ? styles.manualTourButton : styles.ctaButton}
              data-tour-voice-action="next"
              onClick={handleNext}
            >
              {centerFallbackActive ? t('tour.next') : ctaLabel}
            </button>
          )}
          {canStartVoiceGuide && (
            <button
              type="button"
              className={styles.ctaButton}
              onClick={() => void startVoiceGuideOnce()}
            >
              <MicrophoneStageIcon size={16} weight="fill" aria-hidden />
              {t(step.voiceGuideCtaKey!)}
            </button>
          )}
        </div>

        <div className={styles.dots} aria-hidden>
          {useContinuousProgress ? (
            <span className={styles.progressTrack}>
              <span className={styles.progressFill} style={{ width: `${progressPercent}%` }} />
            </span>
          ) : (
            Array.from({ length: totalSteps }, (_, index) => (
              <span
                key={index}
                className={cx(
                  'dot',
                  index < stepNumber - 1 && 'dotDone',
                  index === stepNumber - 1 && 'dotCurrent'
                )}
              />
            ))
          )}
        </div>
      </div>
    </div>,
    document.body
  )
}
