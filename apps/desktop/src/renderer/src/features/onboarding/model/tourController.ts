/**
 * 引导运行时状态机（zustand vanilla 单例，模式对齐 chatStore）。
 *
 * 职责边界：这里只管「跑到哪一步」的纯状态推进与完成落盘；
 * 锚点解析/位置强制/事件订阅等 DOM 与 IPC 副作用在 TourHost / TourOverlay。
 */
import { useStore } from 'zustand'
import { createStore, type StoreApi } from 'zustand/vanilla'

import { isEmpty,toNullable } from '@velaros/core'

import type { OnboardingOptionalFeature } from './onboardingOptionalFeatures'
import { hasTourBeenShown, markTourFinished, type TourFinishStatus } from './tourProgressStore'
import type { TourDefinition, TourStepDefinition } from './tourTypes'

export interface TourRuntimeState {
  status: 'idle' | 'running'
  /** manual=用户操作；voice=哈基米语音陪同并代操作当前静态引导。 */
  guidanceMode: 'manual' | 'voice'
  tour: Nullable<TourDefinition>
  /** 启动时按 when 过滤后的实跑步骤序列。 */
  steps: readonly TourStepDefinition[]
  /** 未经过用户运行时决策裁剪的资格步骤，用于返回修改选择后重新计算。 */
  sourceSteps: readonly TourStepDefinition[]
  branchSelections: Readonly<Record<string, string>>
  optionalFeatures: Nullable<readonly OnboardingOptionalFeature[]>
  stepIndex: number
  /** 「重新观看」入口发出的启动请求；由 TourHost 消费（它持有资格上下文）。 */
  requestedTourId: Nullable<string>
  requestedGuidanceMode: 'manual' | 'voice'
}

function createInitialTourState(): TourRuntimeState {
  return {
    status: 'idle',
    guidanceMode: 'manual',
    tour: null,
    steps: [],
    sourceSteps: [],
    branchSelections: {},
    optionalFeatures: null,
    stepIndex: 0,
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

/** 任意组件可调用的启动请求（例如设置页重看或哈基米语音召回）。 */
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

/** 启动引导；steps 为已按资格过滤的序列，空序列直接忽略。 */
export function startTour(
  tour: TourDefinition,
  steps: readonly TourStepDefinition[],
  guidanceMode: TourRuntimeState['guidanceMode'] = 'manual'
): void {
  if (isEmpty(steps)) return

  tour.onStart?.()

  tourStore.setState({
    status: 'running',
    guidanceMode,
    tour,
    steps,
    sourceSteps: steps,
    branchSelections: {},
    optionalFeatures: null,
    stepIndex: 0,
    requestedTourId: null,
    requestedGuidanceMode: 'manual',
  })
}

export function shouldIncludeTourStepForOptionalFeatures(
  step: TourStepDefinition,
  optionalFeatures: Nullable<readonly OnboardingOptionalFeature[]>
): boolean {
  if (!optionalFeatures) return true

  const selectedOptionalFeatures = new Set(optionalFeatures)
  if (step.optionalFeature && !selectedOptionalFeatures.has(step.optionalFeature)) return false
  if (
    step.optionalFeaturesAny &&
    !step.optionalFeaturesAny.some((feature) => selectedOptionalFeatures.has(feature))
  )
    return false
  return true
}

function applyRuntimeSelections(
  sourceSteps: readonly TourStepDefinition[],
  branchSelections: Readonly<Record<string, string>>,
  optionalFeatures: Nullable<readonly OnboardingOptionalFeature[]>
): readonly TourStepDefinition[] {
  return sourceSteps.filter((step) => {
    if (step.runtimeBranch) {
      const branch = branchSelections[step.runtimeBranch.group]
      if (branch && branch !== step.runtimeBranch.value) return false
    }
    return shouldIncludeTourStepForOptionalFeatures(step, optionalFeatures)
  })
}

function preserveCurrentStepIndex(
  state: TourRuntimeState,
  steps: readonly TourStepDefinition[]
): number {
  const currentStepId = state.steps[state.stepIndex]?.id
  if (!currentStepId) return Math.min(state.stepIndex, Math.max(0, steps.length - 1))
  const nextIndex = steps.findIndex((step) => step.id === currentStepId)
  return nextIndex >= 0 ? nextIndex : Math.min(state.stepIndex, Math.max(0, steps.length - 1))
}

/** 用户做出分支选择后，按完整资格序列重新保留公共步骤与当前分支。 */
export function selectTourBranch(group: string, value: string): void {
  const state = tourStore.getState()
  if (state.status !== 'running') return

  const branchSelections = { ...state.branchSelections, [group]: value }
  const steps = applyRuntimeSelections(state.sourceSteps, branchSelections, state.optionalFeatures)
  tourStore.setState({
    steps,
    branchSelections,
    stepIndex: preserveCurrentStepIndex(state, steps),
  })
}

/** 入门偏好提交后，只保留用户明确感兴趣的进阶功能教学。 */
export function selectTourOptionalFeatures(features: readonly OnboardingOptionalFeature[]): void {
  const state = tourStore.getState()
  if (state.status !== 'running') return

  const optionalFeatures = [...features]
  const steps = applyRuntimeSelections(state.sourceSteps, state.branchSelections, optionalFeatures)
  tourStore.setState({
    steps,
    optionalFeatures,
    stepIndex: preserveCurrentStepIndex(state, steps),
  })
}

/** 在当前运行序列中跳到指定步骤（用于自由对话与“继续引导”的显式分流）。 */
export function goToTourStep(stepId: string): void {
  const state = tourStore.getState()
  if (state.status !== 'running') return
  const stepIndex = state.steps.findIndex((step) => step.id === stepId)
  if (stepIndex < 0) return
  tourStore.setState({ stepIndex })
}

/** 跳过当前交互阶段；目标被运行时过滤时，落到定义序列中其后的首个有效步骤。 */
export function skipTourStep(targetStepId?: string): void {
  const state = tourStore.getState()
  if (state.status !== 'running' || !targetStepId) {
    advanceTour()
    return
  }

  const directTargetIndex = state.steps.findIndex((step) => step.id === targetStepId)
  if (directTargetIndex > state.stepIndex) {
    tourStore.setState({ stepIndex: directTargetIndex })
    return
  }

  const definitionSteps = state.tour?.steps ?? state.sourceSteps
  const targetDefinitionIndex = definitionSteps.findIndex((step) => step.id === targetStepId)
  if (targetDefinitionIndex >= 0) {
    const selectedStepIds = new Set(state.steps.map((step) => step.id))
    const fallbackTargetId = definitionSteps
      .slice(targetDefinitionIndex)
      .find((step) => selectedStepIds.has(step.id))?.id
    const fallbackTargetIndex = fallbackTargetId
      ? state.steps.findIndex((step) => step.id === fallbackTargetId)
      : -1
    if (fallbackTargetIndex > state.stepIndex) {
      tourStore.setState({ stepIndex: fallbackTargetIndex })
      return
    }
  }

  advanceTour()
}

function finishTour(status: TourFinishStatus): void {
  const { tour } = tourStore.getState()
  if (tour) markTourFinished(tour, status)

  tourStore.setState(createInitialTourState())
}

/** 推进一步；越过最后一步即完成落盘。 */
export function advanceTour(): void {
  const state = tourStore.getState()
  if (state.status !== 'running') return

  if (state.stepIndex + 1 >= state.steps.length) {
    finishTour('completed')
    return
  }

  tourStore.setState({ stepIndex: state.stepIndex + 1 })
}

/** 返回上一个可恢复步骤；未声明目标时按实跑序列回退一步。 */
export function retreatTour(targetStepId?: string): void {
  const state = tourStore.getState()
  if (state.status !== 'running' || state.stepIndex <= 0) return

  const targetIndex = targetStepId ? state.steps.findIndex((step) => step.id === targetStepId) : -1
  tourStore.setState({
    stepIndex:
      targetIndex >= 0 && targetIndex < state.stepIndex ? targetIndex : state.stepIndex - 1,
  })
}

/** 用户主动放弃整个引导：记跳过，之后不再自动弹出。 */
export function skipTour(): void {
  if (tourStore.getState().status !== 'running') return
  finishTour('skipped')
}

/** 保留当前静态引导，只把后续按钮和选择交给哈基米语音控制。 */
export function activateTourVoiceGuidance(): void {
  if (tourStore.getState().status !== 'running') return
  tourStore.setState({ guidanceMode: 'voice' })
}

/** 把主窗口引导交给另一个窗口继续，不提前写完成记录。 */
export function handoffTour(): void {
  if (tourStore.getState().status !== 'running') return
  tourStore.setState(createInitialTourState())
}

/** 是否应该自动开播（当前版本从未自动展示过）。 */
export function shouldAutoStartTour(tour: TourDefinition): boolean {
  return tourStore.getState().status === 'idle' && !hasTourBeenShown(tour)
}
