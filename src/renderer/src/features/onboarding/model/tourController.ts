/**
 * 引导运行时状态机（zustand vanilla 单例，模式对齐 chatStore）。
 *
 * 职责边界：这里只管「跑到哪一步」的纯状态推进与完成落盘；
 * 锚点解析/位置强制/事件订阅等 DOM 与 IPC 副作用在 TourHost / TourOverlay。
 */
import { useStore } from 'zustand'
import { createStore, type StoreApi } from 'zustand/vanilla'

import { isEmpty, toNullable } from '@velaros-ai/velaros/core'

import { hasTourBeenShown, markTourFinished, type TourFinishStatus } from './tourProgressStore'
import type { TourDefinition, TourStepDefinition } from './tourTypes'

interface TourRuntimeState {
  status: 'idle' | 'running'
  /** manual=用户操作；voice=语音引导陪同并代操作当前静态引导。 */
  guidanceMode: 'manual' | 'voice'
  tour: Nullable<TourDefinition>
  /** 当前引导的步骤序列。 */
  steps: readonly TourStepDefinition[]
  stepIndex: number
  /** 当前从主题选择页进入的阶段。 */
  activeStageId: Nullable<string>
  /** 已经完成或主动返回过的阶段，用于主题选择页反馈。 */
  visitedStageIds: readonly string[]
  /** 「重新观看」入口发出的启动请求；由 TourHost 消费。 */
  requestedTourId: Nullable<string>
  requestedGuidanceMode: 'manual' | 'voice'
}

function createInitialTourState(): TourRuntimeState {
  return {
    status: 'idle',
    guidanceMode: 'manual',
    tour: null,
    steps: [],
    stepIndex: 0,
    activeStageId: null,
    visitedStageIds: [],
    requestedTourId: null,
    requestedGuidanceMode: 'manual',
  }
}

function createTourStore(): StoreApi<TourRuntimeState> {
  return createStore<TourRuntimeState>(() => createInitialTourState())
}

const hotData = import.meta.hot?.data as LooseOptional<{
  tourStore?: StoreApi<TourRuntimeState>
}>

export const tourStore: StoreApi<TourRuntimeState> = hotData?.tourStore ?? createTourStore()

if (import.meta.hot) {
  import.meta.hot.data.tourStore = tourStore
}

export function useTourStore<T>(selector: (state: TourRuntimeState) => T): T {
  return useStore(tourStore, selector)
}

export function getTourCurrentStep(state: TourRuntimeState): Nullable<TourStepDefinition> {
  if (state.status !== 'running') return null
  return toNullable(state.steps[state.stepIndex])
}

/** 任意组件可调用的启动请求（例如设置页重看或语音引导召回）。 */
export function requestTourStart(
  tourId: string,
  guidanceMode: TourRuntimeState['guidanceMode'] = 'manual'
): void {
  tourStore.setState({
    ...createInitialTourState(),
    requestedTourId: tourId,
    requestedGuidanceMode: guidanceMode,
  })
}

export function clearTourStartRequest(): void {
  tourStore.setState({ requestedTourId: null, requestedGuidanceMode: 'manual' })
}

/** 启动引导；空序列直接忽略。 */
export function startTour(
  tour: TourDefinition,
  steps: readonly TourStepDefinition[],
  guidanceMode: TourRuntimeState['guidanceMode'] = 'manual'
): void {
  if (isEmpty(steps)) return

  tourStore.setState({
    status: 'running',
    guidanceMode,
    tour,
    steps,
    stepIndex: 0,
    activeStageId: null,
    visitedStageIds: [],
    requestedTourId: null,
    requestedGuidanceMode: 'manual',
  })
}

function finishTour(status: TourFinishStatus): void {
  const { tour } = tourStore.getState()
  if (tour) markTourFinished(tour, status)

  tourStore.setState(createInitialTourState())
}

function findStageMenuIndex(state: TourRuntimeState): number {
  return state.steps.findIndex((step) => step.stageMenu)
}

function returnToStageMenu(markVisited: boolean): void {
  const state = tourStore.getState()
  if (state.status !== 'running') return

  const stageMenuIndex = findStageMenuIndex(state)
  if (stageMenuIndex < 0) return

  const visitedStageIds =
    markVisited && state.activeStageId && !state.visitedStageIds.includes(state.activeStageId)
      ? [...state.visitedStageIds, state.activeStageId]
      : state.visitedStageIds
  tourStore.setState({
    stepIndex: stageMenuIndex,
    activeStageId: null,
    visitedStageIds,
  })
}

// 插件状态变化时按步骤 ID 保留位置，入口消失则回到主题页。
export function updateTourDefinition(tour: TourDefinition): void {
  const state = tourStore.getState()
  const current = getTourCurrentStep(state)
  if (!current || state.tour?.id !== tour.id) return
  const index = tour.steps.findIndex((step) => step.id === current.id)
  tourStore.setState({
    tour,
    steps: tour.steps,
    stepIndex: index < 0 ? 0 : index,
    activeStageId: index < 0 ? null : state.activeStageId,
  })
}

/** 从主题选择页进入一个阶段。 */
export function selectTourStage(stageId: string): void {
  const state = tourStore.getState()
  if (state.status !== 'running') return

  const stage = state.tour?.stages?.find((candidate) => candidate.id === stageId)
  const firstStepId = stage?.stepIds[0]
  if (!firstStepId) return

  const stepIndex = state.steps.findIndex(
    (step) => step.id === firstStepId && step.stageId === stageId
  )
  if (stepIndex < 0) return

  tourStore.setState({ stepIndex, activeStageId: stageId })
}

/** 主动离开当前阶段，回到主题选择页。 */
export function leaveTourStage(): void {
  returnToStageMenu(true)
}

/** 推进一步；越过最后一步即完成落盘。 */
export function advanceTour(): void {
  const state = tourStore.getState()
  if (state.status !== 'running') return

  if (state.activeStageId) {
    const nextStep = state.steps[state.stepIndex + 1]
    if (nextStep?.stageId === state.activeStageId) {
      tourStore.setState({ stepIndex: state.stepIndex + 1 })
      return
    }

    returnToStageMenu(true)
    return
  }

  if (state.stepIndex + 1 >= state.steps.length) {
    finishTour('completed')
    return
  }

  tourStore.setState({ stepIndex: state.stepIndex + 1 })
}

/** 返回上一步。 */
export function retreatTour(): void {
  const state = tourStore.getState()
  if (state.status !== 'running' || state.stepIndex <= 0) return

  if (state.activeStageId) {
    const previousStep = state.steps[state.stepIndex - 1]
    if (previousStep?.stageId !== state.activeStageId) {
      returnToStageMenu(false)
      return
    }
  }
  tourStore.setState({ stepIndex: state.stepIndex - 1 })
}

/** 用户主动放弃整个引导：记跳过，之后不再自动弹出。 */
export function skipTour(): void {
  if (tourStore.getState().status !== 'running') return
  finishTour('skipped')
}

/** 是否应该自动开播（该引导从未展示过）。 */
export function shouldAutoStartTour(tour: TourDefinition): boolean {
  return tourStore.getState().status === 'idle' && !hasTourBeenShown(tour)
}
