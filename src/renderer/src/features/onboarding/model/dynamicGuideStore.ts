/**
 * 动态引导气泡状态（zustand vanilla 单例）：承接主进程 guide_op 经
 * Onboarding_GuideCommand 推送的气泡，用户应答由 DynamicGuideHost 投回主进程。
 */
import type { VelarHookGuideBubbleInput } from '@velaros/ipc'
import { useStore } from 'zustand'
import { createStore, type StoreApi } from 'zustand/vanilla'

interface DynamicGuideBubbleState {
  bubbleId: string
  bubble: VelarHookGuideBubbleInput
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
  dynamicGuideStore.setState({ active: { bubbleId, bubble } })
}

export function hideDynamicGuideBubble(): void {
  dynamicGuideStore.setState({ active: null })
}
