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
  onPromptFeaturesEnabled: (promptFeatures: ChatPromptFeatureId[]) => void
  sessionId: string
}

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

    if (event.detail?.sessionId !== sessionIdLatest.current) {
      return
    }

    const promptFeatures = Array.isArray(event.detail?.promptFeatures)
      ? event.detail.promptFeatures.filter(
          (feature: unknown): feature is ChatPromptFeatureId =>
            typeof feature === 'string' &&
            PluginPromptFeatureIds.has(feature as ChatPromptFeatureId)
        )
      : []

    if (promptFeatures.isEmpty) {
      return
    }

    onPromptFeaturesEnabledLatest.current(promptFeatures)
  })

  useEventListener(PromptFeaturesEnabledEventName, handlePromptFeaturesEnabled)
}
