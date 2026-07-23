import { useCallback, useEffect, useMemo, useState } from 'react'

import { ChatProviderPresets } from '@velaros/core/constants/chat'
import type { ContextSummarizerProviderTarget } from '@velaros/core/types'
import { type SelectOption } from '@velaros/ui/primitives/forms/Select'

import type { ContextSummarizerModelSettingsCardProps } from '@components/business/model'
import { useRendererPreferences, useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { isProviderAvailableForModelSelection } from '@utils/model/modelOptions.utils'
import { useI18n } from '@/i18n'

export function useContextSummarizerModelSettings(): ContextSummarizerModelSettingsCardProps {
  const { t } = useI18n()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const { contextSummarizer, providerRuntimeConfigs, setContextSummarizerConfig } =
    useSystemConfig().modelProvider
  const [modelDraft, setModelDraft] = useState(contextSummarizer.model)

  useEffect(() => {
    setModelDraft(contextSummarizer.model)
  }, [contextSummarizer.model])

  const providerOptions = useMemo(
    (): Array<SelectOption<ContextSummarizerProviderTarget>> => [
      {
        value: 'chat-config',
        label: t('settings.providerFollowChatAuto'),
        description: t('settings.providerFollowChatAutoHint'),
      },
      ...ChatProviderPresets.filter(
        (preset) =>
          isProviderAvailableForModelSelection(preset.id, providerRuntimeConfigs) &&
          (!preset.debugOnly || debugFeaturesEnabled || preset.id === contextSummarizer.provider)
      ).map((preset) => ({
        value: preset.id,
        label: preset.label,
        description: preset.description,
      })),
    ],
    [contextSummarizer.provider, debugFeaturesEnabled, providerRuntimeConfigs, t]
  )

  const optionValueSet = useMemo(
    () => new Set(providerOptions.map((opt) => opt.value)),
    [providerOptions]
  )

  const providerSelection = useMemo((): ContextSummarizerProviderTarget => {
    if (optionValueSet.has(contextSummarizer.provider)) return contextSummarizer.provider

    return 'chat-config'
  }, [contextSummarizer.provider, optionValueSet])

  const handleProviderChange = useCallback(
    (value: ContextSummarizerProviderTarget) => {
      void setContextSummarizerConfig({ provider: value })
    },
    [setContextSummarizerConfig]
  )

  const commitModelDraft = useCallback(() => {
    const next = modelDraft.trim()
    if (next === contextSummarizer.model) return

    void setContextSummarizerConfig({ model: next })
  }, [contextSummarizer.model, modelDraft, setContextSummarizerConfig])

  const copy = useMemo(
    (): ContextSummarizerModelSettingsCardProps['copy'] => ({
      summarizerProviderLabel: t('settings.summarizerProviderLabel'),
      summarizerProviderHint: t('settings.summarizerProviderHint'),
      summarizerModelLabel: t('settings.summarizerModelLabel'),
      summarizerModelHint: t('settings.summarizerModelHint'),
      summarizerModelPlaceholder: t('settings.summarizerModelPlaceholder'),
    }),
    [t]
  )

  return {
    copy,
    providerSelection,
    providerOptions,
    modelDraft,
    modelInputDisabled: providerSelection === 'chat-config',
    setModelDraft,
    onProviderChange: handleProviderChange,
    onModelDraftCommit: commitModelDraft,
  }
}
