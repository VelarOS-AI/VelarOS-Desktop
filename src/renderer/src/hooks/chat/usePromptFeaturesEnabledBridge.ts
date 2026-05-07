import { useEffect } from 'react'
import type { ChatPromptFeatureId } from '@shared/types'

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
  useEffect(() => {
    const handlePromptFeaturesEnabled = (event: Event): void => {
      if (!(event instanceof CustomEvent)) {
        return
      }

      if (event.detail?.sessionId !== sessionId) {
        return
      }

      const promptFeatures = Array.isArray(event.detail?.promptFeatures)
        ? event.detail.promptFeatures.filter(
            (feature: unknown): feature is ChatPromptFeatureId =>
              typeof feature === 'string' &&
              PluginPromptFeatureIds.has(feature as ChatPromptFeatureId)
          )
        : []

      if (!promptFeatures.length) {
        return
      }

      onPromptFeaturesEnabled(promptFeatures)
    }

    window.addEventListener(PromptFeaturesEnabledEventName, handlePromptFeaturesEnabled)
    return () =>
      window.removeEventListener(PromptFeaturesEnabledEventName, handlePromptFeaturesEnabled)
  }, [onPromptFeaturesEnabled, sessionId])
}
