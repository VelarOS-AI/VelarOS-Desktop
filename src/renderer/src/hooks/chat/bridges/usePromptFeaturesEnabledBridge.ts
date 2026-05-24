import type { ChatPromptFeatureId } from '@shared/types'
import { normalizePromptFeatures } from '@shared/constants/promptFeatures'
import { useEventListener, useLatest, useMemoizedFn } from '@hooks/generic'

const PromptFeaturesEnabledEventName = 'velaros:prompt-features-enabled'

interface UsePromptFeaturesEnabledBridgeOptions {
  onPromptFeaturesEnabled: (promptFeatures: ChatPromptFeatureId[]) => void | Promise<void>
  sessionId: string
}

type PromptFeaturesEnabledSettlement = (result: { ok: boolean }) => void

export function usePromptFeaturesEnabledBridge({
  onPromptFeaturesEnabled,
  sessionId,
}: UsePromptFeaturesEnabledBridgeOptions): void {
  const sessionIdLatest = useLatest(sessionId)
  const onPromptFeaturesEnabledLatest = useLatest(onPromptFeaturesEnabled)

  const handlePromptFeaturesEnabled = useMemoizedFn((event: Event): void => {
    if (!(event instanceof CustomEvent)) {
      return
    }

    const settle = isFunction(event.detail?.settle)
      ? (event.detail.settle as PromptFeaturesEnabledSettlement)
      : null

    if (event.detail?.sessionId !== sessionIdLatest.current) {
      return
    }

    const promptFeatures = normalizePromptFeatures(
      isArray(event.detail?.promptFeatures)
        ? event.detail.promptFeatures.filter(
            (feature: unknown): feature is ChatPromptFeatureId => isString(feature)
          )
        : []
    )

    if (promptFeatures.isEmpty) {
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
}
