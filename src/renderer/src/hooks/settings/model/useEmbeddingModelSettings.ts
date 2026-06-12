import { useCallback, useEffect, useMemo, useState } from 'react'

import { ChatProviderPresets } from '@velaros/core/constants/chat'
import type { EmbeddingProviderTarget } from '@velaros/core/types'
import { type SelectOption } from '@velaros/ui/primitives/forms/Select'

import type { EmbeddingModelSettingsCardProps } from '@components/business/model/EmbeddingModelSettingsCard'
import { useRendererPreferences, useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useI18n } from '@/i18n'

export function useEmbeddingModelSettings(): EmbeddingModelSettingsCardProps {
  const { t } = useI18n()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const { memoryEmbedding, setMemoryEmbeddingConfig } = useSystemConfig().modelProvider
  const [modelDraft, setModelDraft] = useState(memoryEmbedding.model)

  useEffect(() => {
    setModelDraft(memoryEmbedding.model)
  }, [memoryEmbedding.model])

  const providerOptions = useMemo((): Array<SelectOption<EmbeddingProviderTarget>> => [
      {
        value: 'auto',
        label: t('settings.providerFollowChatAuto'),
        description: t('settings.providerFollowChatAutoHint'),
      },
      ...ChatProviderPresets.filter(
        (preset) =>
          !preset.debugOnly || debugFeaturesEnabled || preset.id === memoryEmbedding.provider
      ).map((preset) => ({
        value: preset.id,
        label: preset.label,
        description: preset.description,
      })),
    ], [debugFeaturesEnabled, memoryEmbedding.provider, t])

  const optionValueSet = useMemo(
    () => new Set(providerOptions.map((opt) => opt.value)),
    [providerOptions]
  )

  const providerSelection = useMemo((): EmbeddingProviderTarget => {
    const normalizedProvider =
      memoryEmbedding.provider === 'chat-config' ? 'auto' : memoryEmbedding.provider
    if (optionValueSet.has(normalizedProvider)) return normalizedProvider

    return 'auto'
  }, [memoryEmbedding.provider, optionValueSet])

  const handleProviderChange = useCallback(
    (value: EmbeddingProviderTarget) => {
      void setMemoryEmbeddingConfig({ provider: value })
    },
    [setMemoryEmbeddingConfig]
  )

  const commitModelDraft = useCallback(() => {
    const next = modelDraft.trim()
    if (next === memoryEmbedding.model) return

    void setMemoryEmbeddingConfig({ model: next })
  }, [memoryEmbedding.model, modelDraft, setMemoryEmbeddingConfig])

  const copy = useMemo(
    (): EmbeddingModelSettingsCardProps['copy'] => ({
      embeddingProviderLabel: t('settings.embeddingProviderLabel'),
      embeddingProviderHint: t('settings.embeddingProviderHint'),
      embeddingModelLabel: t('settings.embeddingModelLabel'),
      embeddingModelHint: t('settings.embeddingModelHint'),
      embeddingModelPlaceholder: t('settings.embeddingModelPlaceholder'),
    }),
    [t]
  )

  return {
    copy,
    providerSelection,
    providerOptions,
    modelDraft,
    setModelDraft,
    onProviderChange: handleProviderChange,
    onModelDraftCommit: commitModelDraft,
  }
}
