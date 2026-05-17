import { useEffect } from 'react'

import type { SelectOption } from '@velaros/ui-foundation'

import {
  getChatProviderPreset,
  getModelProviderIdsByAdapterKind,
  getModelProviderManifest,
} from '@shared/constants/chat'
import { isOpenRouterCompatibleProvider } from '@shared/constants/modelCatalog'
import { MaxExecutionStepCount, MinExecutionStepCount } from '@shared/constants/steps'
import type { AgentProviderAdapterConfig } from '@shared/types'
import type { AgentExperienceMode } from '@shared/types'
import type {
  ModelProviderConfigCardControl,
  TeamModelConfigImportCardProps,
} from '@components/business/model'
import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat'
import {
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

interface UseModelSettingsReturn {
  experienceCard: {
    mode: AgentExperienceMode
    modeOptions: Array<{ value: AgentExperienceMode; label: string }>
    maxSteps: {
      visible: boolean
      value: number
      min: number
      max: number
      onChange: (value: number) => void
    }
    onModeChange: (value: AgentExperienceMode) => void
  }
  providerCard: {
    control: ModelProviderConfigCardControl
    compatibilityNote?: string
  }
  embeddingCard: {
    provider: {
      value: 'auto'
      options: Array<SelectOption<'auto'>>
      disabled: boolean
      onChange: (value: 'auto') => void
    }
    model: {
      value: string
      disabled: boolean
      placeholder: string
      onChange: (value: string) => void
    }
  }
  teamConfigImport: Nullable<TeamModelConfigImportCardProps>
  footer: {
    saveState: ReturnType<typeof useChatConfig>['saveState']
    error: ReturnType<typeof useChatConfig>['error']
  }
}

export function useModelSettings(): UseModelSettingsReturn {
  const { t } = useI18n()
  const { execution, modelProvider } = useSystemConfig()
  const { agentExperienceMode, maxSteps, setAgentExperienceMode, setMaxSteps } = execution
  const {
    memoryEmbedding,
    providerRuntimeConfigs,
    setMemoryEmbeddingConfig,
    setProviderRuntimeConfig,
  } = modelProvider
  const {
    config: cfg,
    error: chatConfigError,
    isReady: isChatConfigReady,
    saveState,
    updateConfig,
  } = useChatConfig()
  const providerPreset = getChatProviderPreset(cfg.provider)
  const {
    providerOptions,
    apiKeyHint,
    modelOptions,
    currentProviderValidationState,
    providerValidationActionLabel,
    providerValidationActionDisabled,
    applyProviderPreset,
    updateApiKey,
    handleApiKeyBlur,
    handleProviderValidationAction,
  } = useProviderModelSettings({
    config: cfg,
    isChatConfigReady,
    providerRuntimeConfigs,
    updateConfig,
    t,
  })
  const teamConfigImport = useTeamModelConfigImportSettings()
  const providerManifest = getModelProviderManifest(cfg.provider)
  const isDevOnlyGatewayProvider = providerManifest.adapterKind === 'airjelly-gateway'
  const canConfigureTeamModel = isOpenRouterCompatibleProvider(cfg.provider)
  const customAdapterProviderId = getModelProviderIdsByAdapterKind('custom-js').first ?? 'custom'
  const isCustomAdapterProvider = providerManifest.adapterKind === 'custom-js'
  const customRuntimeConfig = providerRuntimeConfigs.find(
    (item) => item.provider === customAdapterProviderId
  )
  const customAdapter = (isPresent(customRuntimeConfig?.adapter) ? customRuntimeConfig?.adapter : null)

  useEffect(() => {
    if (memoryEmbedding.provider !== 'auto') {
      void setMemoryEmbeddingConfig({ provider: 'auto' })
    }
  }, [memoryEmbedding.provider, setMemoryEmbeddingConfig])

  const agentExperienceOptions = [
    { value: 'team' as const, label: t('settings.agentExperienceTeam') },
    { value: 'solo' as const, label: t('settings.agentExperienceSolo') },
  ] satisfies Array<{ value: AgentExperienceMode; label: string }>
  const embeddingProviderOptions = [
    {
      value: 'auto' as const,
      label: t('settings.embeddingProviderAuto'),
      description: t('settings.embeddingProviderAutoHint'),
    },
  ] satisfies Array<SelectOption<'auto'>>

  const providerCardControl: ModelProviderConfigCardControl = {
    provider: {
      value: cfg.provider,
      options: providerOptions,
      onChange: applyProviderPreset,
    },
    apiKey: {
      value: cfg.apiKey || providerPreset.defaultApiKey || '',
      hint: apiKeyHint,
      disabled: isDevOnlyGatewayProvider,
      validationState: currentProviderValidationState || undefined,
      actionLabel: providerValidationActionLabel,
      actionDisabled: providerValidationActionDisabled,
      onChange: updateApiKey,
      onBlur: handleApiKeyBlur,
      onValidate: handleProviderValidationAction,
    },
    baseURL: {
      value: cfg.baseURL,
      visible: isCustomAdapterProvider,
      onChange: (baseURL: string) => {
        void updateConfig({ baseURL })
      },
    },
    model: {
      value: cfg.model,
      options: modelOptions,
      invalid: false,
      onChange: (model: string) => {
        void updateConfig({ model })
      },
    },
    adapter: isCustomAdapterProvider
      ? {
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
        }
      : undefined,
  }

  return {
    experienceCard: {
      mode: agentExperienceMode,
      modeOptions: agentExperienceOptions,
      maxSteps: {
        visible: agentExperienceMode === 'solo',
        value: maxSteps,
        min: MinExecutionStepCount,
        max: MaxExecutionStepCount,
        onChange: (value) => {
          void setMaxSteps(value)
        },
      },
      onModeChange: (value) => {
        void setAgentExperienceMode(value)
      },
    },
    providerCard: {
      control: providerCardControl,
      compatibilityNote: providerPreset.compatibilityNote,
    },
    embeddingCard: {
      provider: {
        value: 'auto',
        options: embeddingProviderOptions,
        disabled: true,
        onChange: (provider) => {
          void setMemoryEmbeddingConfig({ provider })
        },
      },
      model: {
        value: isDevOnlyGatewayProvider ? '' : memoryEmbedding.model,
        disabled: isDevOnlyGatewayProvider,
        placeholder: t('settings.embeddingModelPlaceholder'),
        onChange: (model) => {
          void setMemoryEmbeddingConfig({ model })
        },
      },
    },
    teamConfigImport:
      agentExperienceMode === 'team' && canConfigureTeamModel ? teamConfigImport : null,
    footer: {
      saveState,
      error: chatConfigError,
    },
  }
}

export type { ProviderValidationState }
