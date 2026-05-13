import { useEffect } from 'react'
import { getChatProviderPreset } from '@shared/constants/chat'
import { DevOnlyGatewayProviderEnabled } from '@shared/constants/features'
import { MaxExecutionStepCount, MinExecutionStepCount } from '@shared/constants/steps'
import type { AgentExperienceMode } from '@shared/types'
import type {
  ModelProviderConfigCardControl,
  TeamModelMatrixCardProps,
} from '@components/business/model'
import type { SelectOption } from '@velaros/ui-foundation'
import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat'
import { useI18n } from '@/i18n'
import { useProviderModelSettings, type ProviderValidationState } from '@hooks/settings/model/useProviderModelSettings'
import { useTeamModelMatrixSettings } from '@hooks/settings/model/useTeamModelMatrixSettings'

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
      options: SelectOption<'auto'>[]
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
  teamMatrix: TeamModelMatrixCardProps | null
  footer: {
    saveState: ReturnType<typeof useChatConfig>['saveState']
    error: ReturnType<typeof useChatConfig>['error']
  }
}

export function useModelSettings(): UseModelSettingsReturn {
  const { t } = useI18n()
  const {
    agentExperienceMode,
    maxSteps,
    memoryEmbedding,
    providerRuntimeConfigs,
    setAgentExperienceMode,
    setMaxSteps,
    setMemoryEmbeddingConfig,
  } = useSystemConfig()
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
  const teamMatrix = useTeamModelMatrixSettings()
  const isDevOnlyGatewayProvider = DevOnlyGatewayProviderEnabled && cfg.provider === 'airjelly'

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
  ] satisfies SelectOption<'auto'>[]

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
      validationState: currentProviderValidationState,
      actionLabel: providerValidationActionLabel,
      actionDisabled: providerValidationActionDisabled,
      onChange: updateApiKey,
      onBlur: handleApiKeyBlur,
      onValidate: handleProviderValidationAction,
    },
    model: {
      value: cfg.model,
      options: modelOptions,
      invalid: false,
      onChange: (model: string) => {
        void updateConfig({ model })
      },
    },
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
    teamMatrix: agentExperienceMode === 'team' ? teamMatrix : null,
    footer: {
      saveState,
      error: chatConfigError,
    },
  }
}

export type { ProviderValidationState }
