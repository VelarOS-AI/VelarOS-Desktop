import { useCallback } from 'react'

import {
  getModelProviderIdsByAdapterKind,
  getModelProviderManifest,
} from '@velaros/core/constants/chat'
import { isOpenRouterCompatibleProvider } from '@velaros/core/constants/modelCatalog'
import type {
  AgentProviderAdapterConfig,
  ChatProviderId,
  ReasoningLanguagePreference,
} from '@velaros/core/types'

import type {
  AuxiliaryModelSettingsCardProps,
  ContextSummarizerModelSettingsCardProps,
  EmbeddingModelSettingsCardProps,
  ModelProviderConfigCardControl,
  TeamModelConfigImportCardProps,
  ThinkingTranslationSettingsCardProps,
} from '@components/business/model'
import { useRendererPreferences, useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { useAuxiliaryModelSettings } from '@hooks/settings/model/useAuxiliaryModelSettings'
import { useContextSummarizerModelSettings } from '@hooks/settings/model/useContextSummarizerModelSettings'
import { useEmbeddingModelSettings } from '@hooks/settings/model/useEmbeddingModelSettings'
import {
  buildProviderPresetChatConfigPatch,
  type ProviderValidationState,
  useProviderModelSettings,
} from '@hooks/settings/model/useProviderModelSettings'
import { useTeamModelConfigImportSettings } from '@hooks/settings/model/useTeamModelConfigImportSettings'
import { downloadTextFile } from '@utils/dom/download.utils'
import { useI18n } from '@/i18n'

const CustomAdapterTemplateFilename = 'velaros-custom-model-adapter.template.js'

function createCustomAdapterTemplate(): string {
  return `module.exports = {
  createLanguageModelFactory({ config, helpers }) {
    const provider = helpers.createOpenAI({
      apiKey: config.apiKey,
      baseURL: config.baseURL,
      name: config.adapter?.providerId || 'custom',
    })

    return (modelId) => provider.chat(modelId)
  },
}
`
}

export interface UseModelSettingsReturn {
  providerCard: {
    control: ModelProviderConfigCardControl
    compatibilityNote?: string
  }
  embeddingCard: EmbeddingModelSettingsCardProps
  summarizerCard: ContextSummarizerModelSettingsCardProps
  autoTranslateThinkingCard: ThinkingTranslationSettingsCardProps
  auxiliaryCard: AuxiliaryModelSettingsCardProps
  teamConfigImport: Nullable<TeamModelConfigImportCardProps>
  footer: {
    saveState: ReturnType<typeof useChatConfig>['saveState']
    error: ReturnType<typeof useChatConfig>['error']
  }
}

export function useModelSettings(): UseModelSettingsReturn {
  const { t } = useI18n()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const { modelProvider } = useSystemConfig()
  const {
    thinking,
    providerRuntimeConfigs,
    setProviderRuntimeConfig,
  } = modelProvider
  const { config: cfg, error: chatConfigError, saveState, updateConfig } = useChatConfig()
  const providerSettings = useProviderModelSettings({
    initialProvider: cfg.provider,
    providerRuntimeConfigs,
    setProviderRuntimeConfig,
    includeDebugProviders: debugFeaturesEnabled,
    t,
  })
  const embeddingCard = useEmbeddingModelSettings()
  const summarizerCard = useContextSummarizerModelSettings()
  const auxiliaryCard = useAuxiliaryModelSettings()
  const teamConfigImport = useTeamModelConfigImportSettings()
  const providerPreset = getModelProviderManifest(providerSettings.provider.selected)
  const providerManifest = getModelProviderManifest(providerSettings.provider.selected)
  const isAirJellyGatewayAdapter = providerManifest.adapterKind === 'airjelly-gateway'
  const canConfigureTeamModel = isOpenRouterCompatibleProvider(providerSettings.provider.selected)
  const customAdapterProviderId = getModelProviderIdsByAdapterKind('custom-js').first ?? 'custom'
  const isCustomAdapterProvider = providerManifest.adapterKind === 'custom-js'
  const canConfigureBaseURL = isCustomAdapterProvider || !!providerManifest.baseURLConfigurable
  const customRuntimeConfig = providerRuntimeConfigs.find(
    (item) => item.provider === customAdapterProviderId
  )
  const customAdapter = toNullable(customRuntimeConfig?.adapter)
  const handleProviderChange = useCallback(
    (provider: ChatProviderId): void => {
      providerSettings.provider.applyPreset(provider)
      void updateConfig(buildProviderPresetChatConfigPatch(provider, providerRuntimeConfigs), {
        persist: 'immediate',
      })
    },
    [providerRuntimeConfigs, providerSettings.provider.applyPreset, updateConfig]
  )
  const handleDefaultModelCommit = useCallback((): void => {
    const nextModel = providerSettings.model.commitDraft()
    if (!nextModel || providerSettings.provider.selected !== cfg.provider) return

    void updateConfig({ model: nextModel }, { persist: 'immediate' })
  }, [
    cfg.provider,
    providerSettings.model.commitDraft,
    providerSettings.provider.selected,
    updateConfig,
  ])

  const providerCardControl: ModelProviderConfigCardControl = {
    provider: {
      value: providerSettings.provider.selected,
      options: providerSettings.provider.options,
      onChange: handleProviderChange,
    },
    apiKey: {
      value: providerSettings.apiKey.value,
      hint: providerSettings.apiKey.hint,
      disabled: isAirJellyGatewayAdapter,
      validationState: providerSettings.validation.currentState || undefined,
      actionLabel: providerSettings.validation.actionLabel,
      actionDisabled: providerSettings.validation.actionDisabled,
      onChange: providerSettings.apiKey.update,
      onBlur: providerSettings.apiKey.handleBlur,
      onValidate: providerSettings.validation.handleAction,
    },
    baseURL: {
      value: providerSettings.baseURL.value,
      visible: canConfigureBaseURL,
      onChange: providerSettings.baseURL.update,
    },
    model: {
      value: providerSettings.model.draft,
      options: providerSettings.model.options,
      loading: providerSettings.model.catalogStatus === 'loading',
      onOpen: providerSettings.model.loadSuggestions,
      onChange: providerSettings.model.updateDraft,
      onCommit: handleDefaultModelCommit,
    },
    adapter: optionalWhen(isCustomAdapterProvider, {
      providerId: customAdapter?.providerId ?? '',
      filename: customAdapter?.filename ?? '',
      onProviderIdChange: (providerId: string) => {
        const nextAdapter: AgentProviderAdapterConfig = {
          kind: 'js',
          providerId,
          filename: customAdapter?.filename ?? '',
          source: customAdapter?.source ?? '',
        }
        void setProviderRuntimeConfig(customAdapterProviderId, {
          enabled: true,
          adapter: nextAdapter,
        })
      },
      onFileImport: (file: File) => {
        const reader = new FileReader()
        reader.onload = (): void => {
          const source = String(reader.result ?? '')
          void setProviderRuntimeConfig(customAdapterProviderId, {
            enabled: true,
            adapter: {
              kind: 'js',
              providerId: customAdapter?.providerId ?? '',
              filename: file.name,
              source,
            },
          })
        }
        reader.readAsText(file, 'UTF-8')
      },
      onDownloadTemplate: () => {
        downloadTextFile(CustomAdapterTemplateFilename, createCustomAdapterTemplate(), {
          mimeType: 'text/javascript;charset=utf-8',
        })
      },
    }),
  }
  const autoTranslateThinkingCard: ThinkingTranslationSettingsCardProps = {
    copy: {
      autoTranslateLabel: t('settings.thinkingAutoTranslateLabel'),
      autoTranslateHint: t('settings.thinkingAutoTranslateHint'),
      reasoningLanguageLabel: t('settings.reasoningLanguageLabel'),
      reasoningLanguageHint: t('settings.reasoningLanguageHint'),
    },
    autoTranslateThinking: thinking.autoTranslateThinking,
    reasoningLanguage: thinking.reasoningLanguage,
    reasoningLanguageOptions: [
      { value: 'auto', label: t('settings.reasoningLanguageAuto') },
      { value: 'zh', label: t('settings.reasoningLanguageChinese') },
      { value: 'en', label: t('settings.reasoningLanguageEnglish') },
    ],
    onAutoTranslateThinkingChange: (enabled: boolean) => {
      void thinking.setConfig({ autoTranslateThinking: enabled })
    },
    onReasoningLanguageChange: (preference: ReasoningLanguagePreference) => {
      void thinking.setConfig({ reasoningLanguage: preference })
    },
  }

  return {
    providerCard: {
      control: providerCardControl,
      compatibilityNote: providerPreset.compatibilityNote,
    },
    embeddingCard,
    summarizerCard,
    autoTranslateThinkingCard,
    auxiliaryCard,
    teamConfigImport: canConfigureTeamModel ? teamConfigImport : null,
    footer: {
      saveState,
      error: chatConfigError,
    },
  }
}

export type { ProviderValidationState }
