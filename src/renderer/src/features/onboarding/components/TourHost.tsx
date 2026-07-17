/**
 * 引导宿主：挂在 MainApp 里，持有路由与云端功能上下文，负责——
 * 1. 当前版本首次启动自动开播（等启动过场退场，每个版本只自动展示一次）；
 * 2. 「重新观看」请求消费（设置页按钮 → requestTourStart）；
 * 3. 步骤位置强制（step.location 不满足时替用户导航过去）；
 * 4. event 型推进规则的订阅生命周期。
 *
 * 引导只在主窗口出现：/light、/file-history、独立工作台不挂 MainApp。
 */
import { type ReactElement, useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import { useMemoizedFn, useTimerScope } from '@hooks/generic'
import { getPageIdFromPath, getPagePath } from '@utils/app/layout.utils'
import { requestInsertChatDraft } from '@utils/chat/chatDraftInsertion.utils'
import {
  dispatchOnboardingShowBrowserSideChat,
  readOnboardingBrowserPageChoice,
  readOnboardingProjectSelection,
} from '@utils/onboarding/onboardingInteractionEvents'
import { resolveWorkbenchProjectForRootPath } from '@/features/workbench/models/project/workbenchProjectResolution'
import { readWorkbenchProjects } from '@/features/workbench/models/project/workbenchProjects'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'
import { useCloudAccount, useCloudFeatureAccess } from '@/runtime/account/CloudAccountContext'

import { readOnboardingProfile } from '../model/onboardingProfileStore'
import {
  advanceTour,
  clearTourStartRequest,
  getTourCurrentStep,
  goToTourStep,
  handoffTour,
  retreatTour,
  shouldAutoStartTour,
  shouldIncludeTourStepForOptionalFeatures,
  skipTour,
  skipTourStep,
  startTour,
  tourStore,
  useTourStore,
} from '../model/tourController'
import { markTourShown } from '../model/tourProgressStore'
import type { TourDefinition, TourEligibilityContext } from '../model/tourTypes'
import {
  clearWorkbenchTourContinuation,
  consumeMainTourContinuation,
  requestWorkbenchTourContinuation,
} from '../model/workbenchTourContinuation'
import { NewUserTour } from '../tours/newUserTour'

import { TourOverlay } from './TourOverlay'

const log = Log.tag('onboarding-tour')

/** 启动过场（StartupIntro）还在场时不开播，避免引导被 9999 层遮住。 */
function isStartupIntroPresent(): boolean {
  return !!document.querySelector('.appStartupIntro')
}

export function TourHost(): Nullable<ReactElement> {
  const navigate = useNavigate()
  const location = useLocation()
  const { state: cloudAccountState } = useCloudAccount()
  const featureAccess = useCloudFeatureAccess()
  const timers = useTimerScope('TourHost')
  const { t, locale } = useI18n()

  const status = useTourStore((state) => state.status)
  const tour = useTourStore((state) => state.tour)
  const steps = useTourStore((state) => state.steps)
  const stepIndex = useTourStore((state) => state.stepIndex)
  const requestedTourId = useTourStore((state) => state.requestedTourId)
  const currentStep = useTourStore(getTourCurrentStep)
  const accountDisplayName =
    cloudAccountState.status === 'ready'
      ? cloudAccountState.snapshot.account.displayName
      : undefined

  /** 拉取资格上下文并按 when 过滤步骤后开播。 */
  const launchTour = useMemoizedFn(
    async (
      definition: TourDefinition,
      startStepId?: string,
      options: { recordShown?: boolean } = {}
    ): Promise<void> => {
      if (tourStore.getState().status === 'running') return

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
      startTour(definition, eligibleSteps)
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

  // 「重新观看」请求：状态机已先卸载当前引导，无视完成记录从第一步重开。
  useEffect(() => {
    if (requestedTourId !== NewUserTour.id) return

    clearTourStartRequest()
    void launchTour(NewUserTour)
  }, [requestedTourId, launchTour])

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
      void rendererIpc.app.openPetWindow({
        locale,
        greeting: t('tour.petTourGreeting'),
        wakeBeforeGreeting: true,
        greetingAutoDismissMs: 6000,
      })
      advanceTour()
      return
    }
    advanceTour()
  })

  const handleRetreat = useMemoizedFn((): void => {
    retreatTour(currentStep?.retreatTargetStepId)
  })

  const handleSkipStep = useMemoizedFn((targetStepId?: string): void => {
    skipTourStep(targetStepId)
  })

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
      onProjectSurfaceChoice={handleProjectSurfaceChoice}
      onChatFollowupChoice={handleChatFollowupChoice}
    />
  )
}
