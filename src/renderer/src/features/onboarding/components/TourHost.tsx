/**
 * 引导宿主：挂在 MainApp 里，持有路由与云端功能上下文，负责——
 * 1. 当前版本首次启动自动开播（等启动过场退场，每个版本只自动展示一次）；
 * 2. 「重新观看」请求消费（设置页按钮 → requestTourStart）；
 * 3. 步骤位置强制（step.location 不满足时替用户导航过去）；
 *
 * 引导只在主窗口出现：/light、/file-history、独立工作台不挂 MainApp。
 */
import { type ReactElement, useEffect, useRef } from 'react'
import { Log } from '@velaros-ai/core'
import { useLocation, useNavigate } from 'react-router-dom'

import { useDesktopUpdateState } from '@hooks/app/useDesktopUpdate'
import { useMemoizedFn, useTimerScope } from '@hooks/generic'
import { getPageIdFromPath, getPagePath } from '@utils/app/layout.utils'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import {
  advanceTour,
  clearTourStartRequest,
  completeTour,
  getTourCurrentStep,
  leaveTourStage,
  retreatTour,
  selectTourStage,
  shouldAutoStartTour,
  skipTour,
  startTour,
  tourStore,
  useTourStore,
} from '../model/tourController'
import { hasTourBeenShown, markTourShown } from '../model/tourProgressStore'
import type { TourDefinition } from '../model/tourTypes'
import { createDesktopUpdateTour } from '../tours/desktopUpdateTour'
import { NewUserTour } from '../tours/newUserTour'

import { TourOverlay } from './TourOverlay'

const log = Log.tag('onboarding-tour')
const EmptyTourStages: NonNullable<TourDefinition['stages']> = []
/** 启动过场（StartupIntro）还在场时不开播，避免引导被 9999 层遮住。 */
function isStartupIntroPresent(): boolean {
  return !!document.querySelector('.appStartupIntro')
}

export function TourHost(): Nullable<ReactElement> {
  const navigate = useNavigate()
  const location = useLocation()
  const { state: cloudAccountState } = useCloudAccount()
  const desktopUpdate = useDesktopUpdateState()
  const timers = useTimerScope('TourHost')

  const status = useTourStore((state) => state.status)
  const steps = useTourStore((state) => state.steps)
  const stepIndex = useTourStore((state) => state.stepIndex)
  const requestedTourId = useTourStore((state) => state.requestedTourId)
  const requestedGuidanceMode = useTourStore((state) => state.requestedGuidanceMode)
  const currentStep = useTourStore(getTourCurrentStep)
  const tour = useTourStore((state) => state.tour)
  const stages = tour?.stages ?? EmptyTourStages
  const activeStageId = useTourStore((state) => state.activeStageId)
  const visitedStageIds = useTourStore((state) => state.visitedStageIds)
  const accountDisplayName =
    cloudAccountState.status === 'ready'
      ? cloudAccountState.snapshot.account.displayName
      : undefined
  const pendingUpdateVersionRef = useRef<Nullable<string>>(null)

  /** 启动当前定义的完整步骤序列。 */
  const launchTour = useMemoizedFn(
    (
      definition: TourDefinition,
      options: {
        recordShown?: boolean
        guidanceMode?: 'manual' | 'voice'
      } = {}
    ): void => {
      if (tourStore.getState().status === 'running') return

      log.debug('launching tour', {
        tourId: definition.id,
        steps: definition.steps.map((step) => step.id),
      })
      if (options.recordShown) markTourShown(definition)
      startTour(definition, definition.steps, options.guidanceMode)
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

  // 首启自动开播：等待启动过场退场，并且每个版本只自动展示一次。
  useEffect(() => {
    if (!shouldAutoStartTour(NewUserTour)) return

    const lease = timers.every(
      250,
      () => {
        if (isStartupIntroPresent()) return
        lease.dispose()
        if (shouldAutoStartTour(NewUserTour)) launchTour(NewUserTour, { recordShown: true })
      },
      { label: 'tour.autoStartGate' }
    )

    return () => lease.dispose()
  }, [timers, launchTour])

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
    launchTour(definition, { recordShown: true })
  }, [desktopUpdate.phase, desktopUpdate.targetVersion, launchTour, requestedTourId, status])

  // 「重新观看」请求：状态机已先卸载当前引导，无视完成记录从第一步重开。
  useEffect(() => {
    if (requestedTourId !== NewUserTour.id) return

    const guidanceMode = requestedGuidanceMode
    clearTourStartRequest()
    launchTour(NewUserTour, { guidanceMode })
  }, [requestedGuidanceMode, requestedTourId, launchTour])

  // 步骤切换时立即做一次位置强制（锚点等待期间由 TourOverlay 周期性补触发）。
  useEffect(() => {
    if (status === 'running') ensureStepLocation()
  }, [status, stepIndex, ensureStepLocation])

  // 需要用户亲手操作的步骤由真实界面事件推进；浮层的“下一步”仍保留为无阻塞兜底。
  useEffect(() => {
    const advance = currentStep?.advance
    if (status !== 'running' || advance?.kind !== 'event') return

    const handleAdvanceEvent = (event: Event): void => {
      const expected = advance.detailMatches
      if (expected) {
        const detail = (event as CustomEvent<unknown>).detail
        if (!detail || typeof detail !== 'object') return
        if (
          !Object.entries(expected).every(
            ([key, value]) => (detail as Record<string, unknown>)[key] === value
          )
        )
          return
      }

      advanceTour()
    }

    window.addEventListener(advance.eventName, handleAdvanceEvent)
    return () => window.removeEventListener(advance.eventName, handleAdvanceEvent)
  }, [currentStep, status])

  const handleSkipTour = useMemoizedFn((): void => {
    skipTour()
  })

  const handleAdvance = useMemoizedFn((): void => {
    advanceTour()
  })

  const handleRetreat = useMemoizedFn((): void => {
    retreatTour()
  })

  const handleSelectStage = useMemoizedFn((stageId: string): void => {
    selectTourStage(stageId)
  })

  const handleLeaveStage = useMemoizedFn((): void => {
    leaveTourStage()
  })

  const handleCompleteTour = useMemoizedFn((): void => {
    completeTour()
  })

  if (status !== 'running' || !currentStep) return null

  return (
    <TourOverlay
      key={currentStep.id}
      step={currentStep}
      stepNumber={stepIndex + 1}
      totalSteps={steps.length}
      accountDisplayName={accountDisplayName}
      stages={stages}
      activeStageId={activeStageId}
      visitedStageIds={visitedStageIds}
      onAdvance={handleAdvance}
      onRetreat={handleRetreat}
      onSkipTour={handleSkipTour}
      onSelectStage={handleSelectStage}
      onLeaveStage={handleLeaveStage}
      onCompleteTour={handleCompleteTour}
      onEnsureLocation={ensureStepLocation}
    />
  )
}
