import {
  getModelProviderIdsByAdapterKind,
  getModelProviderManifest,
} from '@shared/constants/chat'
import { isOpenRouterCompatibleProvider } from '@shared/constants/modelCatalog'
import {
  MaxExecutionStepCount,
  MaxTeamStepCount,
  MinExecutionStepCount,
} from '@shared/constants/steps'
import type { AgentProviderAdapterConfig } from '@shared/types'
import type {
  EmbeddingModelSettingsCardProps,
  ModelProviderConfigCardControl,
  TeamExecutionBudgetCardProps,
  TeamModelConfigImportCardProps,
} from '@components/business/model'
import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat'
import { useEmbeddingModelSettings } from '@hooks/settings/model/useEmbeddingModelSettings'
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
  providerCard: {
    control: ModelProviderConfigCardControl
    compatibilityNote?: string
  }
  embeddingCard: EmbeddingModelSettingsCardProps
  teamExecutionBudget: TeamExecutionBudgetCardProps
  teamConfigImport: Nullable<TeamModelConfigImportCardProps>
  footer: {
    saveState: ReturnType<typeof useChatConfig>['saveState']
    error: ReturnType<typeof useChatConfig>['error']
  }
}

export function useModelSettings(): UseModelSettingsReturn {
  const { t } = useI18n()
  const { execution, modelProvider, teamModel } = useSystemConfig()
  const { providerRuntimeConfigs, setProviderRuntimeConfig } = modelProvider
  const { maxSteps, setMaxSteps } = execution
  const { teamMaxSteps, teamWorkerMaxSteps, setTeamStepConfig } = teamModel
  const {
    config: cfg,
    error: chatConfigError,
    saveState,
  } = useChatConfig()
  const providerSettings = useProviderModelSettings({
    initialProvider: cfg.provider,
    providerRuntimeConfigs,
    setProviderRuntimeConfig,
    t,
  })
  const embeddingCard = useEmbeddingModelSettings()
  const teamConfigImport = useTeamModelConfigImportSettings()
  const providerPreset = getModelProviderManifest(providerSettings.selectedProvider)
  const providerManifest = getModelProviderManifest(providerSettings.selectedProvider)
  const isAirJellyGatewayAdapter = providerManifest.adapterKind === 'airjelly-gateway'
  const canConfigureTeamModel = isOpenRouterCompatibleProvider(providerSettings.selectedProvider)
  const customAdapterProviderId = getModelProviderIdsByAdapterKind('custom-js').first ?? 'custom'
  const isCustomAdapterProvider = providerManifest.adapterKind === 'custom-js'
  const customRuntimeConfig = providerRuntimeConfigs.find(
    (item) => item.provider === customAdapterProviderId
  )
  const customAdapter = (toNullable(customRuntimeConfig?.adapter))

  const providerCardControl: ModelProviderConfigCardControl = {
    provider: {
      value: providerSettings.selectedProvider,
      options: providerSettings.providerOptions,
      onChange: providerSettings.applyProviderPreset,
    },
    apiKey: {
      value: providerSettings.apiKeyValue,
      hint: providerSettings.apiKeyHint,
      disabled: isAirJellyGatewayAdapter,
      validationState: providerSettings.currentProviderValidationState || undefined,
      actionLabel: providerSettings.providerValidationActionLabel,
      actionDisabled: providerSettings.providerValidationActionDisabled,
      onChange: providerSettings.updateApiKey,
      onBlur: providerSettings.handleApiKeyBlur,
      onValidate: providerSettings.handleProviderValidationAction,
    },
    baseURL: {
      value: providerSettings.baseURLValue,
      visible: isCustomAdapterProvider,
      onChange: providerSettings.updateBaseURL,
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
  const teamExecutionBudget: TeamExecutionBudgetCardProps = {
    copy: {
      title: t('settings.teamExecutionBudgetTitle'),
      hint: t('settings.teamExecutionBudgetHint'),
      soloStepsLabel: t('settings.maxStepsLabel'),
      soloStepsHint: t('settings.maxStepsHint'),
      workerStepsLabel: t('settings.teamWorkerMaxStepsLabel'),
      workerStepsHint: t('settings.teamWorkerMaxStepsHint'),
      totalStepsLabel: t('settings.teamMaxStepsLabel'),
      totalStepsHint: t('settings.teamMaxStepsHint'),
    },
    soloSteps: {
      value: maxSteps,
      min: MinExecutionStepCount,
      max: MaxExecutionStepCount,
      onChange: (value) => {
        void setMaxSteps(value)
      },
    },
    workerSteps: {
      value: teamWorkerMaxSteps,
      min: MinExecutionStepCount,
      max: MaxTeamStepCount,
      onChange: (value) => {
        void setTeamStepConfig({ teamWorkerMaxSteps: value })
      },
    },
    totalSteps: {
      value: teamMaxSteps,
      min: MinExecutionStepCount,
      max: MaxTeamStepCount,
      onChange: (value) => {
        void setTeamStepConfig({ teamMaxSteps: value })
      },
    },
  }

  return {
    providerCard: {
      control: providerCardControl,
      compatibilityNote: providerPreset.compatibilityNote,
    },
    embeddingCard,
    teamExecutionBudget,
    teamConfigImport: canConfigureTeamModel ? teamConfigImport : null,
    footer: {
      saveState,
      error: chatConfigError,
    },
  }
}

export type { ProviderValidationState }
