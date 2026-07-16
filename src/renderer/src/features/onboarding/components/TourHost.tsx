/**
 * 引导宿主：挂在 MainApp 里，持有路由与云端功能上下文，负责——
 * 1. 首次启动自动开播（等启动过场退场，且本引导未完成/未跳过）；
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
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'
import { useCloudFeatureAccess } from '@/runtime/account/CloudAccountContext'

import { showLocalDynamicGuideBubble } from '../model/dynamicGuideStore'
import {
  advanceTour,
  clearTourStartRequest,
  getTourCurrentStep,
  shouldAutoStartTour,
  skipTour,
  startTour,
  tourStore,
  useTourStore,
} from '../model/tourController'
import type { TourDefinition, TourEligibilityContext } from '../model/tourTypes'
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
  const featureAccess = useCloudFeatureAccess()
  const timers = useTimerScope('TourHost')
  const { t } = useI18n()

  const status = useTourStore((state) => state.status)
  const tour = useTourStore((state) => state.tour)
  const steps = useTourStore((state) => state.steps)
  const stepIndex = useTourStore((state) => state.stepIndex)
  const requestedTourId = useTourStore((state) => state.requestedTourId)
  const currentStep = useTourStore(getTourCurrentStep)

  /** 拉取资格上下文并按 when 过滤步骤后开播。 */
  const launchTour = useMemoizedFn(async (definition: TourDefinition): Promise<void> => {
    if (tourStore.getState().status === 'running') return

    const [catalogResult, chatConfigResult] = await Promise.all([
      rendererIpc.settings.listAppResourcePlugins(),
      rendererIpc.settings.getChatConfig(),
    ])
    const context: TourEligibilityContext = {
      plugins: catalogResult.ok ? catalogResult.data.plugins : [],
      chatProvider: chatConfigResult.ok ? chatConfigResult.data.provider : null,
      featureAccess,
    }
    const eligibleSteps = definition.steps.filter((step) => !step.when || step.when(context))

    log.debug('launching tour', {
      tourId: definition.id,
      steps: eligibleSteps.map((step) => step.id),
    })
    startTour(definition, eligibleSteps)
  })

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

  // 首启自动开播：内测门控（official/administrator）+ 功能开关解析完成 +
  // 未看过 + 启动过场已退场。普通用户暂不开放，见 velar-ai-driven-guide 决策。
  useEffect(() => {
    if (!featureAccess.resolved || !featureAccess.experimentalFeatures) return
    if (!shouldAutoStartTour(NewUserTour)) return

    const lease = timers.every(
      250,
      () => {
        if (isStartupIntroPresent()) return
        lease.dispose()
        if (shouldAutoStartTour(NewUserTour)) void launchTour(NewUserTour)
      },
      { label: 'tour.autoStartGate' }
    )

    return () => lease.dispose()
  }, [featureAccess.resolved, featureAccess.experimentalFeatures, timers, launchTour])

  // 「重新观看」请求：无视完成记录直接开播。
  useEffect(() => {
    if (requestedTourId !== NewUserTour.id) return

    clearTourStartRequest()
    void launchTour(NewUserTour)
  }, [requestedTourId, launchTour])

  // 真机演示预填：带提示词的步骤激活时，把固定提示词塞进聊天输入框（懒加载重试）。
  useEffect(() => {
    if (status !== 'running' || !currentStep?.demoDraftKey) return

    const prompt = t(currentStep.demoDraftKey)
    const tryInsert = (attempt: number): void => {
      if (requestInsertChatDraft(prompt) || attempt >= 15) return
      timers.after(250, () => tryInsert(attempt + 1), { label: 'tour.demoDraftRetry' })
    }
    tryInsert(0)
  }, [status, currentStep, t, timers])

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
    showLocalDynamicGuideBubble(`tour-skip-restart-${Date.now()}`, {
      anchorId: 'sidebar-account',
      title: t('tour.skipRestartTitle'),
      body: t('tour.skipRestartBody'),
      placement: 'right',
    })
  })

  if (status !== 'running' || !currentStep) return null

  return (
    <TourOverlay
      key={currentStep.id}
      step={currentStep}
      stepNumber={stepIndex + 1}
      totalSteps={steps.length}
      onAdvance={advanceTour}
      onSkipTour={handleSkipTour}
      onEnsureLocation={ensureStepLocation}
    />
  )
}
