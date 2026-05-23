import type { ChatPromptFeatureId } from '@shared/types'
import { useEventListener, useLatest, useMemoizedFn } from '@hooks/generic'

const PromptFeaturesEnabledEventName = 'velaros:prompt-features-enabled'
const PluginPromptFeatureIds = new Set<ChatPromptFeatureId>([
  'office',
  'office-document',
  'office-spreadsheet',
  'office-presentation',
  'office-pdf-convert',
  'office-pdf-edit',
  'office-latex-pdf',
  'browser',
  'widget',
])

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

    const settle =
      typeof event.detail?.settle === 'function'
        ? (event.detail.settle as PromptFeaturesEnabledSettlement)
        : null

    if (event.detail?.sessionId !== sessionIdLatest.current) {
      return
    }

    const promptFeatures = isArray(event.detail?.promptFeatures)
      ? event.detail.promptFeatures.filter(
          (feature: unknown): feature is ChatPromptFeatureId =>
            isString(feature) && PluginPromptFeatureIds.has(feature as ChatPromptFeatureId)
        )
      : []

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
