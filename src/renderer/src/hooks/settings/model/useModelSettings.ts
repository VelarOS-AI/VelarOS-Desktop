import { useCallback, useEffect, useRef, useState } from 'react'

import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'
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
  listProviderSettingsConnections,
  type ProviderValidationState,
  useProviderModelSettings,
} from '@/hooks/settings/model/useProviderModelSettings'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'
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
      if (
        !modelProvider.isReady ||
        !isProviderSettingsSelectionEnabled(desktopProviderProtocol(provider), providerOptions)
      )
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
  const connections = protocol
    ? listProviderSettingsConnections(protocol, providerRuntimeConfigs)
    : []
  const addConnection = async (): Promise<void> => {
    if (!protocol || !modelProvider.isReady) return
    const ticket = {}
    selectionTicket.current = ticket
    const provider = connections.length
      ? ((protocol + ':' + crypto.randomUUID()) as ChatProviderId)
      : protocol
    const result = await setProviderRuntimeConfig(provider, {
      enabled: true,
      displayName: '',
      apiKey: '',
      baseURL: '',
      defaultModel: '',
    })
    if (!result.ok || selectionTicket.current !== ticket) return
    providerSettings.provider.selectConnection(provider)
    await replaceConfig({ provider, model: '' })
  }
  const removeConnection = async (id: ChatProviderId): Promise<void> => {
    if (!protocol || !modelProvider.isReady || !connections.some((row) => row.provider === id))
      return
    const ticket = {}
    selectionTicket.current = ticket
    const result = await setProviderRuntimeConfig(
      id,
      id === protocol
        ? { enabled: false, displayName: '', apiKey: '', baseURL: '', defaultModel: '' }
        : null
    )
    if (!result.ok || selectionTicket.current !== ticket || id !== selected) return
    const next = connections.find((row) => row.provider !== id)
    if (next) await replaceConfig(applyProviderPreset(next.provider))
    else {
      providerSettings.provider.selectConnection(protocol)
      await replaceConfig({ provider: protocol, model: '' })
    }
  }
  const [fileError, setFileError] = useState<Nullable<AppError>>(null)
  const providerCardControl: ModelProviderConfigCardControl = {
    revealFile: () => {
      setFileError(null)
      void rendererIpc.settings
        .revealSettingsFile()
        .then(Result.unwrap)
        .catch((error: unknown) => setFileError(AppError.from(error)))
    },
    managedByCloud,
    connection:
      selected && protocol && isDesktopGateway(selected)
        ? {
            name: providerSettings.displayName,
            nameLabel: t('settings.connectionName'),
            listLabel: t('settings.providerConnections'),
            rows: connections.map((row, index) => ({
              id: row.provider,
              label:
                row.displayName?.trim() || t('settings.numberedConnection', { number: index + 1 }),
              address: row.baseURL,
            })),
            selected,
            select: handleProviderChange,
            addLabel: t('settings.addConnection'),
            removeLabel: t('settings.removeConnection'),
            add: () => void addConnection(),
            remove: (id) => void removeConnection(id),
          }
        : undefined,
    provider: {
      value: protocol ?? null,
      disabled: !modelProvider.isReady,
      options: providerOptions,
      onChange: (id) => {
        const first = listProviderSettingsConnections(id, providerRuntimeConfigs)[0]
        handleProviderChange(first?.provider ?? id)
      },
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
      error: fileError ?? chatConfigError,
    },
  }
}

export type { ProviderValidationState }
