/**
 * 动态引导气泡状态（zustand vanilla 单例）：既承接主进程 guide_op 经
 * Onboarding_GuideCommand 推送的气泡，也承接 renderer 本地说明气泡；
 * 只有前者的用户应答会由 DynamicGuideHost 投回主进程。
 */
import type { VelarHookGuideBubbleInput } from '@velaros-ai/core/types'
import { useStore } from 'zustand'
import { createStore, type StoreApi } from 'zustand/vanilla'

export interface DynamicGuideBubbleState {
  bubbleId: string
  bubble: VelarHookGuideBubbleInput
  /** 用户应答是否需要回传主进程的 guide_op 中继。 */
  reportAnswer: boolean
}

interface DynamicGuideState {
  active: Nullable<DynamicGuideBubbleState>
}

function createDynamicGuideStore(): StoreApi<DynamicGuideState> {
  return createStore<DynamicGuideState>(() => ({ active: null }))
}

const hotData = import.meta.hot?.data as LooseOptional<{
  dynamicGuideStore?: StoreApi<DynamicGuideState>
}>

export const dynamicGuideStore: StoreApi<DynamicGuideState> =
  hotData?.dynamicGuideStore ?? createDynamicGuideStore()

if (import.meta.hot) {
  import.meta.hot.data.dynamicGuideStore = dynamicGuideStore
}

export function useDynamicGuideStore<T>(selector: (state: DynamicGuideState) => T): T {
  return useStore(dynamicGuideStore, selector)
}

export function showDynamicGuideBubble(bubbleId: string, bubble: VelarHookGuideBubbleInput): void {
  dynamicGuideStore.setState({ active: { bubbleId, bubble, reportAnswer: true } })
}

/** 显示 renderer 自己发起的说明气泡；关闭时不回传 guide_op。 */
export function showLocalDynamicGuideBubble(
  bubbleId: string,
  bubble: VelarHookGuideBubbleInput
): void {
  dynamicGuideStore.setState({ active: { bubbleId, bubble, reportAnswer: false } })
}

export function hideDynamicGuideBubble(): void {
  dynamicGuideStore.setState({ active: null })
}
