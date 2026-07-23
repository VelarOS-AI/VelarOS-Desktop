/**
 * 引导宿主：挂在 MainApp 里，持有路由与云端功能上下文，负责——
 * 1. 当前版本首次启动自动开播（等启动过场退场，每个版本只自动展示一次）；
 * 2. 「重新观看」请求消费（设置页按钮 → requestTourStart）；
 * 3. 步骤位置强制（step.location 不满足时替用户导航过去）；
 * 4. event 型推进规则的订阅生命周期。
 *
 * 引导只在主窗口出现：/light、/file-history、独立工作台不挂 MainApp。
 */
import { type ReactElement, useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { isBlank, Log, toOptional } from '@velaros/core'
import type {
  PetOnboardingTourAction,
  PetOnboardingTourCommandRequest,
  PetOnboardingTourContext,
} from '@velaros/ipc'
import { resolveWorkbenchProjectForRootPath } from '@velaros/workbench/models/project/workbenchProjectResolution'
import { readWorkbenchProjects } from '@velaros/workbench/models/project/workbenchProjects'

import { useDesktopUpdateState } from '@hooks/app/useDesktopUpdate'
import { useMemoizedFn, useTimerScope } from '@hooks/generic'
import { getPageIdFromPath, getPagePath } from '@utils/app/layout.utils'
import { requestInsertChatDraft } from '@utils/chat/chatDraftInsertion.utils'
import {
  dispatchOnboardingShowBrowserSideChat,
  readOnboardingBrowserPageChoice,
  readOnboardingProjectSelection,
} from '@utils/onboarding/onboardingInteractionEvents'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'
import { useCloudAccount, useCloudFeatureAccess } from '@/runtime/account/CloudAccountContext'

import { showLocalDynamicGuideBubble } from '../model/dynamicGuideStore'
import { readOnboardingProfile } from '../model/onboardingProfileStore'
import { findTourAnchorElement } from '../model/tourAnchors'
import {
  activateTourVoiceGuidance,
  advanceTour,
  clearTourStartRequest,
  getTourCurrentStep,
  goToTourStep,
  handoffTour,
  requestTourStart,
  retreatTour,
  shouldAutoStartTour,
  shouldIncludeTourStepForOptionalFeatures,
  skipTour,
  skipTourStep,
  startTour,
  tourStore,
  useTourStore,
} from '../model/tourController'
import { hasTourBeenShown, markTourShown } from '../model/tourProgressStore'
import type { TourDefinition, TourEligibilityContext } from '../model/tourTypes'
import {
  clearWorkbenchTourContinuation,
  consumeMainTourContinuation,
  requestWorkbenchTourContinuation,
} from '../model/workbenchTourContinuation'
import { createDesktopUpdateTour } from '../tours/desktopUpdateTour'
import { findExplorationEntry } from '../tours/explorationPool'
import { NewUserTour } from '../tours/newUserTour'

import { TourOverlay } from './TourOverlay'

const log = Log.tag('onboarding-tour')
const VoiceTourActions = new Set<PetOnboardingTourAction>([
  'next',
  'previous',
  'skip-step',
  'exit',
  'choose',
  'activate',
])

/** 启动过场（StartupIntro）还在场时不开播，避免引导被 9999 层遮住。 */
function isStartupIntroPresent(): boolean {
  return !!document.querySelector('.appStartupIntro')
}

function normalizeVoiceChoiceText(value: string): string {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[\s\p{P}]/gu, '')
}

function clickVoiceTourTarget(target: Nullable<HTMLElement>): boolean {
  if (!target || (target instanceof HTMLButtonElement && target.disabled)) return false
  target.click()
  return true
}

function isVoiceTourOptionSelected(target: Nullable<HTMLElement>): boolean {
  return target?.dataset.selected === 'true' || target?.getAttribute('aria-pressed') === 'true'
}

function findVoiceTourChoice(
  option: string,
  currentAnchor: Nullable<HTMLElement>
): Nullable<HTMLElement> {
  const query = normalizeVoiceChoiceText(option)
  if (isBlank(query)) return null

  const candidates = new Set<HTMLElement>(
    document.querySelectorAll<HTMLElement>('[data-tour-voice-option]')
  )
  if (currentAnchor) {
    candidates.add(currentAnchor)
    currentAnchor
      .querySelectorAll<HTMLElement>('button, [role="button"]')
      .forEach((candidate) => candidates.add(candidate))
  }
  document
    .querySelectorAll<HTMLElement>('[data-tour-workspace-dock-menu] button, [role="menu"] button')
    .forEach((candidate) => candidates.add(candidate))

  let best: Nullable<HTMLElement> = null
  let bestScore = 0
  for (const candidate of candidates) {
    if (candidate instanceof HTMLButtonElement && candidate.disabled) continue
    const labels = [
      candidate.dataset.tourVoiceOption ?? '',
      candidate.getAttribute('aria-label') ?? '',
      candidate.textContent ?? '',
    ]
      .map(normalizeVoiceChoiceText)
      .filter((label) => !isBlank(label))
    const score = labels.reduce((current, label) => {
      if (label === query) return Math.max(current, 4)
      if (label.includes(query)) return Math.max(current, 3)
      if (query.includes(label)) return Math.max(current, 2)
      return current
    }, 0)
    if (score <= bestScore) continue
    best = candidate
    bestScore = score
  }
  return best
}

export function TourHost(): Nullable<ReactElement> {
  const navigate = useNavigate()
  const location = useLocation()
  const { state: cloudAccountState } = useCloudAccount()
  const featureAccess = useCloudFeatureAccess()
  const desktopUpdate = useDesktopUpdateState()
  const timers = useTimerScope('TourHost')
  const { t, locale } = useI18n()

  const status = useTourStore((state) => state.status)
  const guidanceMode = useTourStore((state) => state.guidanceMode)
  const tour = useTourStore((state) => state.tour)
  const steps = useTourStore((state) => state.steps)
  const stepIndex = useTourStore((state) => state.stepIndex)
  const requestedTourId = useTourStore((state) => state.requestedTourId)
  const requestedGuidanceMode = useTourStore((state) => state.requestedGuidanceMode)
  const currentStep = useTourStore(getTourCurrentStep)
  const accountDisplayName =
    cloudAccountState.status === 'ready'
      ? cloudAccountState.snapshot.account.displayName
      : undefined
  const pendingUpdateVersionRef = useRef<Nullable<string>>(null)

  /** 只读取引导层本身的可见文案；不采集被聚光页面或聊天正文。 */
  const readCurrentVoiceTourContext = useMemoizedFn((): Nullable<PetOnboardingTourContext> => {
    const runtime = tourStore.getState()
    const step = getTourCurrentStep(runtime)
    if (runtime.status !== 'running' || !step) return null

    const root = Array.from(document.querySelectorAll<HTMLElement>('[data-tour-step]')).find(
      (candidate) => candidate.dataset.tourStep === step.id
    )
    const dialog = root?.querySelector<HTMLElement>('[role="dialog"]')
    const cleanText = (value: LooseOptional<string>, maxLength: number): string =>
      (value ?? '').replace(/\s+/gu, ' ').trim().slice(0, maxLength)
    const visibleOptionSet = new Set<string>()
    const selectedOptionSet = new Set<string>()
    const addVisibleOption = (option: HTMLElement): void => {
      if (option.getClientRects().length === 0) return
      const label = cleanText(
        option.dataset.tourVoiceOption ??
          option.getAttribute('aria-label') ??
          option.getAttribute('title') ??
          option.textContent,
        200
      )
      if (!label) return
      visibleOptionSet.add(label)
      if (isVoiceTourOptionSelected(option)) selectedOptionSet.add(label)
    }
    root?.querySelectorAll<HTMLElement>('[data-tour-voice-option]').forEach(addVisibleOption)
    const anchor = step.anchorId ? findTourAnchorElement(step.anchorId) : null
    anchor?.querySelectorAll<HTMLElement>('button, [role="button"]').forEach(addVisibleOption)
    document
      .querySelectorAll<HTMLElement>('[data-tour-workspace-dock-menu] button, [role="menu"] button')
      .forEach(addVisibleOption)
    const visibleOptions = [...visibleOptionSet].slice(0, 24)
    const selectedOptions = [...selectedOptionSet].filter((option) =>
      visibleOptions.includes(option)
    )
    const availableActionSet = new Set<PetOnboardingTourAction>(
      root
        ? Array.from(root.querySelectorAll<HTMLElement>('[data-tour-voice-action]'))
            .map((action) => action.dataset.tourVoiceAction as PetOnboardingTourAction)
            .filter((action) => VoiceTourActions.has(action))
        : []
    )
    if (step.anchorId) availableActionSet.add('activate')
    if (visibleOptions.length > 0) availableActionSet.add('choose')
    const availableActions = [...availableActionSet]
    const anchorLabel = cleanText(
      anchor?.getAttribute('aria-label') ?? anchor?.getAttribute('title'),
      500
    )

    return {
      stepId: step.id,
      stepNumber: runtime.stepIndex + 1,
      totalSteps: runtime.steps.length,
      title: cleanText(dialog?.getAttribute('aria-label') ?? t(step.titleKey), 500),
      body: cleanText(t(step.bodyKey), 2000),
      visibleText: cleanText(dialog?.innerText ?? dialog?.textContent, 4000),
      visibleOptions,
      selectedOptions,
      availableActions,
      anchorLabel: toOptional(anchorLabel),
    }
  })

  const publishCurrentVoiceTourContext = useMemoizedFn(async (): Promise<boolean> => {
    try {
      const result = await rendererIpc.app.setPetOnboardingTourContext(
        readCurrentVoiceTourContext()
      )
      return result.updated
    } catch (error) {
      log.warn('failed to publish onboarding context for Hajimi', error)
      return false
    }
  })

  /** 拉取资格上下文并按 when 过滤步骤后开播。 */
  const launchTour = useMemoizedFn(
    async (
      definition: TourDefinition,
      startStepId?: string,
      options: {
        recordShown?: boolean
        guidanceMode?: 'manual' | 'voice'
      } = {}
    ): Promise<void> => {
      if (tourStore.getState().status === 'running') return

      if (definition.id === NewUserTour.id && options.guidanceMode !== 'voice') {
        // 手动引导里的哈基米仍由最后的「认识哈基米」显式召唤；若正是哈基米
        // 通过语音工具召回引导，则必须保留宠物窗与实时会话共同主持流程。
        try {
          await rendererIpc.app.petDismiss()
        } catch (error) {
          log.warn('failed to keep Hajimi closed before onboarding', error)
        }
      }

      const [catalogResult, chatConfigResult] = await Promise.all([
        rendererIpc.settings.listAppResourcePlugins(),
        rendererIpc.settings.getChatConfig(),
      ])
      const context: TourEligibilityContext = {
        plugins: catalogResult.ok ? catalogResult.data.plugins : [],
        chatProvider: chatConfigResult.ok ? chatConfigResult.data.provider : null,
        featureAccess,
        officialAccount:
          cloudAccountState.status === 'ready' && !!cloudAccountState.snapshot.account.official,
      }
      let eligibleSteps = definition.steps.filter((step) => !step.when || step.when(context))
      if (startStepId) {
        const selectedFeatures = readOnboardingProfile()?.featureInterests ?? []
        eligibleSteps = eligibleSteps.filter((step) =>
          shouldIncludeTourStepForOptionalFeatures(step, selectedFeatures)
        )
        const startIndex = eligibleSteps.findIndex((step) => step.id === startStepId)
        if (startIndex >= 0) eligibleSteps = eligibleSteps.slice(startIndex)
      }

      log.debug('launching tour', {
        tourId: definition.id,
        steps: eligibleSteps.map((step) => step.id),
      })
      if (options.recordShown) markTourShown(definition)
      startTour(definition, eligibleSteps, options.guidanceMode)
    }
  )

  /** 步骤位置强制：不在目标页/目标设置 tab 时替用户导航过去（幂等）。 */
  const ensureStepLocation = useMemoizedFn((): void => {
    const step = getTourCurrentStep(tourStore.getState())
    const target = step?.location
    if (!target) return

    const currentPage = getPageIdFromPath(location.pathname)
    const currentTab = new URLSearchParams(location.search).get('tab')
    const pageMatches = currentPage === target.page
    const tabMatches = !target.settingsTab || currentTab === target.settingsTab
    if (pageMatches && tabMatches) return

    if (target.settingsTab) {
      const search = new URLSearchParams({
        tab: target.settingsTab,
        request: String(Date.now()),
      })
      if (target.settingsFocus) search.set('focus', target.settingsFocus)
      void navigate({ pathname: getPagePath(target.page), search: search.toString() })
      return
    }

    void navigate(getPagePath(target.page))
  })

  const showPetVoiceGuideFeature = useMemoizedFn((feature: string): void => {
    const entry = findExplorationEntry(`explore-${feature}`)
    if (!entry) return

    const target = entry.step.location
    if (target?.settingsTab) {
      const search = new URLSearchParams({
        tab: target.settingsTab,
        request: String(Date.now()),
      })
      if (target.settingsFocus) search.set('focus', target.settingsFocus)
      void navigate({ pathname: getPagePath(target.page), search: search.toString() })
    } else if (target) {
      void navigate(getPagePath(target.page))
    }

    showLocalDynamicGuideBubble(`pet-voice-${feature}-${crypto.randomUUID()}`, {
      anchorId: entry.step.anchorId,
      title: t(entry.step.titleKey),
      body: t(entry.step.bodyKey),
      placement: entry.step.placement,
    })
  })

  useEffect(
    () =>
      rendererIpc.app.onPetVoiceGuideFeature((event) => {
        showPetVoiceGuideFeature(event.feature)
      }),
    [showPetVoiceGuideFeature]
  )

  // 语音陪同期间每次切步都发布最新的引导层快照；结束后立即清空，避免读到旧步骤。
  useEffect(() => {
    if (status !== 'running' || guidanceMode !== 'voice') {
      void rendererIpc.app.setPetOnboardingTourContext(null).catch((error) => {
        log.warn('failed to clear Hajimi onboarding context', error)
      })
      return
    }
    const lease = timers.after(
      0,
      () => {
        void publishCurrentVoiceTourContext()
      },
      { label: 'tour.publishVoiceContext' }
    )
    return () => lease.dispose()
  }, [guidanceMode, publishCurrentVoiceTourContext, status, stepIndex, timers])

  // 首启自动开播：账号与功能开关已解析 + 未看过 + 启动过场已退场。
  // 官方与普通用户都开放，账号差异只由 step.when 控制具体内容。
  useEffect(() => {
    if (!featureAccess.resolved) return
    if (!shouldAutoStartTour(NewUserTour)) return

    const lease = timers.every(
      250,
      () => {
        if (isStartupIntroPresent()) return
        lease.dispose()
        if (shouldAutoStartTour(NewUserTour))
          void launchTour(NewUserTour, undefined, { recordShown: true })
      },
      { label: 'tour.autoStartGate' }
    )

    return () => lease.dispose()
  }, [featureAccess.resolved, timers, launchTour])

  // 更新引导与新手引导共用唯一运行槽：先记住发现的目标版本，空闲后再启动。
  // 新手引导未展示时始终优先；更新引导以目标版本为 id，每个版本只出现一次。
  useEffect(() => {
    const targetVersion = desktopUpdate.targetVersion?.trim()
    if (desktopUpdate.phase === 'available' && targetVersion) {
      const definition = createDesktopUpdateTour(targetVersion)
      if (!hasTourBeenShown(definition)) pendingUpdateVersionRef.current = targetVersion
    }

    const pendingVersion = pendingUpdateVersionRef.current
    if (
      !pendingVersion ||
      status !== 'idle' ||
      requestedTourId === NewUserTour.id ||
      shouldAutoStartTour(NewUserTour)
    )
      return

    const definition = createDesktopUpdateTour(pendingVersion)
    if (hasTourBeenShown(definition)) {
      pendingUpdateVersionRef.current = null
      return
    }

    pendingUpdateVersionRef.current = null
    void launchTour(definition, undefined, { recordShown: true })
  }, [desktopUpdate.phase, desktopUpdate.targetVersion, launchTour, requestedTourId, status])

  // 「重新观看」请求：状态机已先卸载当前引导，无视完成记录从第一步重开。
  useEffect(() => {
    if (requestedTourId !== NewUserTour.id) return

    const guidanceMode = requestedGuidanceMode
    clearTourStartRequest()
    void launchTour(NewUserTour, undefined, { guidanceMode })
  }, [requestedGuidanceMode, requestedTourId, launchTour])

  // 独立 Workbench 演示结束后，回到主窗口继续顶部切换器与公共/可选功能教学。
  useEffect(() => {
    const resume = (): void => {
      const startStepId = consumeMainTourContinuation()
      if (startStepId) void launchTour(NewUserTour, startStepId)
    }
    resume()
    window.addEventListener('storage', resume)
    return () => window.removeEventListener('storage', resume)
  }, [launchTour])

  // 真机演示输入框准备：可预填固定提示词，也可清空后让用户亲手输入。
  useEffect(() => {
    if (
      status !== 'running' ||
      !currentStep ||
      (!currentStep.demoDraftKey &&
        !currentStep.demoDraftFromBrowserPageChoice &&
        !currentStep.resetComposer)
    )
      return

    const prompt = currentStep.demoDraftKey
      ? t(currentStep.demoDraftKey)
      : currentStep.demoDraftFromBrowserPageChoice
        ? (readOnboardingBrowserPageChoice()?.prompt ?? '')
        : ''
    const tryInsert = (attempt: number): void => {
      if (requestInsertChatDraft(prompt, { replace: true }) || attempt >= 15) return
      timers.after(250, () => tryInsert(attempt + 1), { label: 'tour.demoDraftRetry' })
    }
    tryInsert(0)
  }, [status, currentStep, t, timers])

  useEffect(() => {
    if (status !== 'running' || !currentStep?.ensureBrowserSideChatOpen) return
    dispatchOnboardingShowBrowserSideChat()
  }, [status, currentStep])

  // 步骤切换时立即做一次位置强制（锚点等待期间由 TourOverlay 周期性补触发）。
  useEffect(() => {
    if (status === 'running') ensureStepLocation()
  }, [status, stepIndex, ensureStepLocation])

  // event 型推进：订阅具名事件源，触发一次即推进并解绑。
  useEffect(() => {
    if (status !== 'running' || !currentStep || currentStep.advance.kind !== 'event') return

    const eventName = currentStep.advance.event
    const source = tour?.eventSources?.[eventName]
    if (!source) {
      // 步骤定义引用了不存在的事件源：视为内容缺陷，跳过该步不卡死引导。
      log.warn('tour step references unknown event source, skipping step', {
        stepId: currentStep.id,
        event: eventName,
      })
      advanceTour()
      return
    }

    let done = false
    const cleanup = source(() => {
      if (done) return
      done = true
      advanceTour()
    })

    return () => {
      done = true
      cleanup()
    }
  }, [status, currentStep, tour])

  const handleSkipTour = useMemoizedFn((): void => {
    skipTour()
  })

  const handleProjectSurfaceChoice = useMemoizedFn(
    async (choice: 'current' | 'workbench'): Promise<void> => {
      if (choice === 'current') {
        advanceTour()
        return
      }

      const projectSelection = readOnboardingProjectSelection()
      if (!projectSelection) {
        advanceTour()
        return
      }
      const { projectRoot, source: projectSource } = projectSelection

      requestWorkbenchTourContinuation({ projectRoot, projectSource })
      try {
        const resolution = resolveWorkbenchProjectForRootPath(projectRoot, readWorkbenchProjects())
        await rendererIpc.app.openWorkbenchWindow({
          projectId: resolution.created ? null : resolution.project.id,
          projectRootPath: projectRoot,
          projectName: resolution.project.name,
        })
        handoffTour()
      } catch (error) {
        clearWorkbenchTourContinuation()
        log.warn('failed to hand off onboarding tour to workbench', { projectRoot, error })
      }
    }
  )

  const handleChatFollowupChoice = useMemoizedFn(
    (choice: 'continue' | 'next', targetStepId?: string): void => {
      if (targetStepId) {
        goToTourStep(targetStepId)
        return
      }
      advanceTour()
    }
  )

  const handleAdvance = useMemoizedFn((): void => {
    if (currentStep?.id === 'finish') {
      if (guidanceMode === 'voice') {
        // 哈基米已从首屏一路陪同，不在收尾再次召唤或重复打招呼。
        advanceTour()
        return
      }
      void rendererIpc.app
        .openPetWindow({
          locale,
          greeting: t('tour.petTourGreeting'),
          wakeBeforeGreeting: true,
          greetingAutoDismissMs: 9000,
        })
        .then(() => advanceTour())
        .catch((error) => {
          log.warn('failed to introduce Hajimi at the end of onboarding', error)
          advanceTour()
        })
      return
    }
    advanceTour()
  })

  const handleStartVoiceGuide = useMemoizedFn(async (): Promise<boolean> => {
    if (currentStep?.id !== 'welcome') return false

    try {
      if (!(await publishCurrentVoiceTourContext())) return false
      await rendererIpc.app.openPetWindow({
        locale,
        startRealtimeOnboarding: true,
      })
      activateTourVoiceGuidance()
      return true
    } catch (error) {
      log.warn('failed to hand onboarding to Hajimi realtime voice', error)
      return false
    }
  })

  const handleRetreat = useMemoizedFn((): void => {
    retreatTour(currentStep?.retreatTargetStepId)
  })

  const handleSkipStep = useMemoizedFn((targetStepId?: string): void => {
    skipTourStep(targetStepId)
  })

  const handlePetVoiceTourCommand = useMemoizedFn(
    (command: PetOnboardingTourCommandRequest): void => {
      if (command.action === 'open') {
        requestTourStart(NewUserTour.id, 'voice')
        return
      }
      const runtime = tourStore.getState()
      const step = getTourCurrentStep(runtime)
      if (command.action === 'exit') {
        if (runtime.status === 'running') handleSkipTour()
        return
      }
      if (runtime.status !== 'running' || runtime.guidanceMode !== 'voice' || !step) return

      const voiceActionTarget = (action: string): Nullable<HTMLElement> =>
        document.querySelector<HTMLElement>(`[data-tour-voice-action="${action}"]`)
      const currentAnchor = step.anchorId ? findTourAnchorElement(step.anchorId) : null

      switch (command.action) {
        case 'next':
          if (clickVoiceTourTarget(voiceActionTarget('next'))) return
          clickVoiceTourTarget(currentAnchor)
          return
        case 'previous':
          if (!clickVoiceTourTarget(voiceActionTarget('previous'))) handleRetreat()
          return
        case 'skip-step':
          if (!clickVoiceTourTarget(voiceActionTarget('skip-step')))
            handleSkipStep(step.skipTargetStepId)
          return
        case 'activate':
          clickVoiceTourTarget(currentAnchor)
          return
        case 'choose':
          {
            const option = findVoiceTourChoice(command.option ?? '', currentAnchor)
            if (!isVoiceTourOptionSelected(option)) clickVoiceTourTarget(option)
          }
          return
      }
    }
  )

  useEffect(
    () =>
      rendererIpc.app.onPetVoiceTourCommand((command) => {
        handlePetVoiceTourCommand(command)
      }),
    [handlePetVoiceTourCommand]
  )

  if (status !== 'running' || !currentStep) return null

  return (
    <TourOverlay
      key={currentStep.id}
      step={currentStep}
      stepNumber={stepIndex + 1}
      totalSteps={steps.length}
      accountDisplayName={accountDisplayName}
      onAdvance={handleAdvance}
      onSkipStep={handleSkipStep}
      onRetreat={handleRetreat}
      onSkipTour={handleSkipTour}
      onEnsureLocation={ensureStepLocation}
      onStartVoiceGuide={handleStartVoiceGuide}
      onProjectSurfaceChoice={handleProjectSurfaceChoice}
      onChatFollowupChoice={handleChatFollowupChoice}
    />
  )
}
