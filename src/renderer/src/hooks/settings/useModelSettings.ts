import { getChatProviderPreset } from '@shared/constants/chat'
import { DevOnlyGatewayProviderEnabled } from '@shared/constants/features'
import { useSystemConfig } from '@/hooks/app/AppConfigProvider'
import type { ModelProviderSettingsCardControl } from '@/components/settings/model/ModelProviderSettingsCard'
import { useChatConfig } from '@/hooks/chat'
import { useI18n } from '@/i18n'
import { useProviderModelSettings, type ProviderValidationState } from './useProviderModelSettings'

interface UseModelSettingsReturn {
  providerCard: {
    control: ModelProviderSettingsCardControl
    compatibilityNote?: string
  }
  footer: {
    saveState: ReturnType<typeof useChatConfig>['saveState']
    error: ReturnType<typeof useChatConfig>['error']
  }
}

export function useModelSettings(): UseModelSettingsReturn {
  const { t } = useI18n()
  const { providerRuntimeConfigs } = useSystemConfig()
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

  const providerCardControl: ModelProviderSettingsCardControl = {
    provider: {
      value: cfg.provider,
      options: providerOptions,
      onChange: applyProviderPreset,
    },
    apiKey: {
      value: cfg.apiKey || providerPreset.defaultApiKey || '',
      hint: apiKeyHint,
      disabled: DevOnlyGatewayProviderEnabled && cfg.provider === 'airjelly',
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
      invalid: currentProviderValidationState?.status === 'invalid' && !!cfg.model,
      onChange: (model: string) => {
        void updateConfig({ model })
      },
    },
  }

  return {
    providerCard: {
      control: providerCardControl,
      compatibilityNote: providerPreset.compatibilityNote,
    },
    footer: {
      saveState,
      error: chatConfigError,
    },
  }
}

export type { ProviderValidationState }
