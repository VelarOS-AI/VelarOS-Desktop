import { isArray, isEmpty,isFunction, isString } from '@velaros-ai/core'
import { normalizePromptFeatures } from '@velaros-ai/core/constants/promptFeatures'
import type { ChatPromptFeatureId } from '@velaros-ai/core/types'

import { useEventListener, useLatest, useMemoizedFn } from '@hooks/generic'

const PromptFeaturesEnabledEventName = 'velaros:prompt-features-enabled'
const PromptFeaturesDisabledEventName = 'velaros:prompt-features-disabled'

interface UsePromptFeaturesEnabledBridgeOptions {
  onPromptFeaturesEnabled: (promptFeatures: ChatPromptFeatureId[]) => void | Promise<void>
  onPromptFeaturesDisabled?: (promptFeatures: ChatPromptFeatureId[]) => void | Promise<void>
  sessionId: string
}

type PromptFeaturesEnabledSettlement = (result: { ok: boolean }) => void

export function usePromptFeaturesEnabledBridge({
  onPromptFeaturesEnabled,
  onPromptFeaturesDisabled,
  sessionId,
}: UsePromptFeaturesEnabledBridgeOptions): void {
  const sessionIdLatest = useLatest(sessionId)
  const onPromptFeaturesEnabledLatest = useLatest(onPromptFeaturesEnabled)
  const onPromptFeaturesDisabledLatest = useLatest(onPromptFeaturesDisabled)

  const handlePromptFeaturesEnabled = useMemoizedFn((event: Event): void => {
    if (!(event instanceof CustomEvent)) return

    const settle = isFunction(event.detail?.settle)
      ? (event.detail.settle as PromptFeaturesEnabledSettlement)
      : null

    // member=session：事件按 sessionId 寻址即可（一个会话即一个工作区）。
    if (event.detail?.sessionId !== sessionIdLatest.current) return

    const promptFeatures = normalizePromptFeatures(
      isArray(event.detail?.promptFeatures)
        ? event.detail.promptFeatures.filter(
            (feature: any): feature is ChatPromptFeatureId => isString(feature)
          )
        : []
    )

    if (isEmpty(promptFeatures)) {
      settle?.({ ok: false })
      return
    }

    void Promise.resolve(
      onPromptFeaturesEnabledLatest.current(promptFeatures)
    ).then(
      () => settle?.({ ok: true }),
      () => settle?.({ ok: false })
    )
  })

  useEventListener(PromptFeaturesEnabledEventName, handlePromptFeaturesEnabled)

  const handlePromptFeaturesDisabled = useMemoizedFn((event: Event): void => {
    if (!(event instanceof CustomEvent)) return
    if (event.detail?.sessionId !== sessionIdLatest.current) return

    const promptFeatures = normalizePromptFeatures(
      isArray(event.detail?.promptFeatures)
        ? event.detail.promptFeatures.filter(
            (feature: any): feature is ChatPromptFeatureId => isString(feature)
          )
        : []
    )
    if (isEmpty(promptFeatures) || !onPromptFeaturesDisabledLatest.current) return

    void Promise.resolve(onPromptFeaturesDisabledLatest.current(promptFeatures))
  })

  useEventListener(PromptFeaturesDisabledEventName, handlePromptFeaturesDisabled)
}
