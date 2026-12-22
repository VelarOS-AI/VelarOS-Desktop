import { useCallback, useEffect, useRef } from 'react'

import { toNullable } from '@velaros-ai/velaros/core'
import type { ChatProviderId } from '@velaros-ai/velaros/model/contracts'

import {
  desktopProviderProtocol,
  isDesktopGateway,
  getDesktopModelProviderPreset,
  listDesktopModelProviderPresets,
} from '@shared/DesktopModelCatalog'
import type { AuxiliaryModelSettingsCardProps } from '@/components/business/model/AuxiliaryModelSettingsCard'
import { type ModelProviderConfigCardControl } from '@/components/business/model/ModelProviderConfigCard'
import { useAppConfig, useRendererPreferences } from '@/hooks/app/provider/AppConfigProvider'
import type { AppConfigDomainStatus } from '@/hooks/app/provider/appContext.shared'
import { useChatConfig } from '@/hooks/chat/config/useChatConfig'
import { useAuxiliaryModelSettings } from '@/hooks/settings/model/useAuxiliaryModelSettings'
import {
  isProviderSettingsSelectionEnabled,
  type ProviderValidationState,
  useProviderModelSettings,
} from '@/hooks/settings/model/useProviderModelSettings'
import { useI18n } from '@/i18n/core/I18nContext'
import { useCloudManagedModelConfigs } from '@/runtime/account/CloudAccountContext'

interface UseModelSettingsReturn {
  auxiliaryCard: AuxiliaryModelSettingsCardProps
  providerCard: {
    control: ModelProviderConfigCardControl
  }
  footer: {
    configStatus: AppConfigDomainStatus
    error: ReturnType<typeof useChatConfig>['error']
  }
}

export function useModelSettings(): UseModelSettingsReturn {
  const { t } = useI18n()
  const auxiliaryCard = useAuxiliaryModelSettings()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const managedModels = useCloudManagedModelConfigs()
  const { modelProvider } = useAppConfig()
  const { providerRuntimeConfigs, setProviderRuntimeConfig } = modelProvider
  const { config: cfg, error: chatConfigError, replaceConfig } = useChatConfig()
  const providerSettings = useProviderModelSettings({
    initialProvider: toNullable(cfg?.provider),
    providerRuntimeConfigs,
    setProviderRuntimeConfig,
    includeDebugProviders: debugFeaturesEnabled,
    managedModels,
    t,
  })
  const providerPreset = listDesktopModelProviderPresets(providerRuntimeConfigs).find(
    (preset) => preset.id === providerSettings.provider.selected
  )
  const providerManifest = providerPreset
  const managedByCloud = !!providerManifest?.managedByCloud
  const isProviderScriptAdapter = providerManifest?.adapterKind === 'provider-script'
  const canConfigureBaseURL = !!providerManifest?.baseURLConfigurable
  const applyProviderPreset = providerSettings.provider.applyPreset
  const providerOptions = providerSettings.provider.options
  const selectionTicket = useRef<Nullable<object>>(null)
  useEffect(
    () => () => {
      selectionTicket.current = null
    },
    []
  )
  const handleProviderChange = useCallback(
    (provider: ChatProviderId): void => {
      if (!modelProvider.isReady || !isProviderSettingsSelectionEnabled(provider, providerOptions))
        return
      const ticket = {}
      selectionTicket.current = ticket

      const nextConfig = applyProviderPreset(provider)
      const preset = getDesktopModelProviderPreset(provider, providerRuntimeConfigs)
      const cloudManagedModel = managedModels.find((entry) => entry.providerId === provider)
      const defaultModel =
        cloudManagedModel?.providerId === 'velar-dev'
          ? (cloudManagedModel.defaultModel ??
            cloudManagedModel.models.find((model) => model.status === 'available')?.id ??
            '')
          : nextConfig.model
      const saveSelection = async (): Promise<void> => {
        if (preset.managedByCloud) {
          const result = await setProviderRuntimeConfig(provider, {
            enabled: true,
            apiKey: preset.defaultApiKey ?? '',
            baseURL: '',
            defaultModel,
          })
          if (!result.ok || selectionTicket.current !== ticket) return
        }
        await replaceConfig({ ...nextConfig, model: defaultModel })
      }
      void saveSelection()
    },
    [
      applyProviderPreset,
      managedModels,
      providerOptions,
      providerRuntimeConfigs,
      modelProvider.isReady,
      setProviderRuntimeConfig,
      replaceConfig,
    ]
  )
  const handleApiKeyChange = useCallback(
    (value: string): void => {
      providerSettings.apiKey.update(value)
    },
    [providerSettings.apiKey]
  )
  const handleBaseURLChange = useCallback(
    (value: string): void => {
      providerSettings.baseURL.update(value)
    },
    [providerSettings.baseURL]
  )
  const selected = providerPreset?.id
  const protocol = selected && desktopProviderProtocol(selected)
  const changeConnection = async (remove: boolean): Promise<void> => {
    if (!selected || !protocol || !isDesktopGateway(selected)) return
    const ticket = {}
    selectionTicket.current = ticket
    const provider = remove ? protocol : ((protocol + ':' + crypto.randomUUID()) as ChatProviderId)
    const result = remove
      ? await setProviderRuntimeConfig(selected, null)
      : await setProviderRuntimeConfig(provider, {
          enabled: true,
          apiKey: '',
          baseURL: '',
          defaultModel: '',
        })
    if (!result.ok || selectionTicket.current !== ticket) return
    if (!remove) providerSettings.provider.selectConnection(provider)
    await replaceConfig(remove ? applyProviderPreset(provider) : { provider, model: '' })
  }
  const providerCardControl: ModelProviderConfigCardControl = {
    managedByCloud,
    connection:
      selected && protocol && isDesktopGateway(selected)
        ? {
            name: providerSettings.displayName,
            nameLabel: t('settings.connectionName'),
            placeholder: getDesktopModelProviderPreset(protocol).label,
            addLabel: t('settings.addConnection'),
            removeLabel: t('settings.removeConnection'),
            add: () => void changeConnection(false),
            remove: selected !== protocol ? () => void changeConnection(true) : undefined,
          }
        : undefined,
    provider: {
      value: providerSettings.provider.selected,
      disabled: !modelProvider.isReady,
      options: providerOptions,
      onChange: handleProviderChange,
    },
    apiKey: {
      value: providerSettings.apiKey.value,
      hint: providerSettings.apiKey.hint,
      disabled: !modelProvider.isReady || !providerPreset || isProviderScriptAdapter,
      validationState: providerSettings.validation.currentState || undefined,
      actionLabel: providerSettings.validation.actionLabel,
      actionDisabled: !modelProvider.isReady || providerSettings.validation.actionDisabled,
      onChange: handleApiKeyChange,
      onBlur: providerSettings.apiKey.handleBlur,
      onValidate: providerSettings.validation.handleAction,
    },
    baseURL: {
      value: providerSettings.baseURL.value,
      visible: canConfigureBaseURL,
      disabled: !modelProvider.isReady,
      onChange: handleBaseURLChange,
      onBlur: providerSettings.baseURL.handleBlur,
    },
  }
  return {
    auxiliaryCard,
    providerCard: {
      control: providerCardControl,
    },
    footer: {
      configStatus: modelProvider,
      error: chatConfigError,
    },
  }
}

export type { ProviderValidationState }
