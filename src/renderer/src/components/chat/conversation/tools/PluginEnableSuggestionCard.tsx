import { CheckIcon, PuzzlePieceIcon } from '@phosphor-icons/react'
import { type ReactElement, useState } from 'react'

import { ActionCard, ActionCardIconButton } from '@velaros/ui-velar'

import type { ChatPromptFeatureId, ContentBlock } from '@shared/types'
import { useI18n } from '@/i18n'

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

function normalizePromptFeatures(features: readonly string[]): ChatPromptFeatureId[] {
  return features.filter(
    (feature): feature is ChatPromptFeatureId =>
      PluginPromptFeatureIds.has(feature as ChatPromptFeatureId)
  )
}

export function PluginEnableSuggestionCard({
  block,
  sessionId,
}: {
  block: Extract<ContentBlock, { type: 'plugin-enable-suggestion' }>
  sessionId: string
}): ReactElement {
  const { t } = useI18n()
  const [enabled, setEnabled] = useState(false)
  const suggestion = block.suggestion
  const promptFeatures = normalizePromptFeatures(suggestion.promptFeatures)

  const handleEnable = (): void => {
    if (promptFeatures.isEmpty) {
      return
    }

    window.dispatchEvent(
      new CustomEvent(PromptFeaturesEnabledEventName, {
        detail: {
          sessionId,
          promptFeatures,
        },
      })
    )
    setEnabled(true)
  }

  return (
    <ActionCard
      tone={enabled ? 'success' : 'warning'}
      icon={
        enabled ? <CheckIcon size={17} weight="bold" /> : <PuzzlePieceIcon size={17} weight="bold" />
      }
      title={suggestion.title || t('pluginEnableSuggestion.title')}
      description={
        enabled
          ? t('pluginEnableSuggestion.enabledDescription')
          : suggestion.description || t('pluginEnableSuggestion.description')
      }
      actions={
        <ActionCardIconButton
          label={enabled ? t('pluginEnableSuggestion.enabled') : t('pluginEnableSuggestion.enable')}
          disabled={enabled || promptFeatures.isEmpty}
          onClick={handleEnable}
        >
          {enabled ? <CheckIcon size={15} weight="bold" /> : <PuzzlePieceIcon size={15} />}
        </ActionCardIconButton>
      }
    />
  )
}
