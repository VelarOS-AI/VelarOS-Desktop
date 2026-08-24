/**
 * 预检切片：读取本地化、系统配置、聊天配置和当前会话模型，
 * 检查供应方密钥与运行时可达性。
 */

import { useCallback } from 'react'
import { isBlank, optionalWhenLazy, toNullable } from '@velaros-ai/core'
import type { ChatNoticeMeta } from '@velaros-ai/ui/conversation'

import {
  getDesktopModelProviderPreset,
  resolveDesktopProviderModel,
} from '@shared/model/DesktopModelCatalog'
import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import {
  getVelarManagedModelSelectionValue,
  getVelarManagedModelUseCase,
  parseVelarManagedModelOptionValue,
} from '@utils/model/modelOptions.utils'
import {
  getCachedProviderValidation,
  getProviderValidationSignature,
  rememberProviderValidation,
  validateProviderRuntimeConfig,
} from '@utils/model/providerValidation.utils'
import { useI18n } from '@/i18n'
import { useCloudManagedModelConfig } from '@/runtime/account/CloudAccountContext'

interface ProviderPreflightResult {
  notice?: ChatNoticeMeta
  focus: 'provider'
}

export function useProviderPreflightValidation(): {
  validateProviderPreflight: () => Promise<ProviderPreflightResult>
} {
  const { t } = useI18n()
  const { modelProvider } = useAppConfig()
  const { providerRuntimeConfigs } = modelProvider
  const { config } = useChatConfig()
  const { currentSession } = useChat()
  const managedModel = useCloudManagedModelConfig()

  const validateProviderPreflight = useCallback(async (): Promise<ProviderPreflightResult> => {
    const effectiveProvider = currentSession.selectedProvider ?? config.provider
    const isCurrentChatProvider = effectiveProvider === config.provider
    const runtimeConfig = providerRuntimeConfigs.find((item) => item.provider === effectiveProvider)
    const providerPreset = getDesktopModelProviderPreset(effectiveProvider, providerRuntimeConfigs)
    const providerManifest = providerPreset
    const effectiveApiKey =
      (isCurrentChatProvider ? config.apiKey : '') ||
      runtimeConfig?.apiKey ||
      providerPreset.defaultApiKey ||
      ''
    const effectiveBaseURL =
      (isCurrentChatProvider ? config.baseURL : '') || runtimeConfig?.baseURL || ''
    const effectiveModel = resolveDesktopProviderModel(
      effectiveProvider,
      currentSession.selectedModel ||
        (isCurrentChatProvider ? config.model : '') ||
        runtimeConfig?.defaultModel ||
        '',
      providerRuntimeConfigs
    )
    const signature = getProviderValidationSignature(
      effectiveProvider,
      effectiveApiKey,
      effectiveBaseURL,
      runtimeConfig?.adapter
    )

    if (effectiveProvider === 'velar') {
      if (!managedModel?.enabled || managedModel.models.length !== 1)
        return {
          focus: 'provider',
          notice: {
            tone: 'error',
            title: t('chat.preflightProviderTitle'),
            description: t('chat.modelTierDisabledByAdministrator'),
          },
        }
      const selectedManagedModelId = parseVelarManagedModelOptionValue(
        getVelarManagedModelSelectionValue(
          managedModel,
          getVelarManagedModelUseCase(currentSession.space),
          currentSession.selectedModel
        )
      )
      const selectedManagedModel = managedModel.routePolicy.models.find(
        (model) => model.id === selectedManagedModelId
      )
      if (!selectedManagedModel || selectedManagedModel.status !== 'available')
        return {
          focus: 'provider',
          notice: {
            tone: 'error',
            title: t('chat.preflightProviderTitle'),
            description:
              selectedManagedModel?.status === 'disabled'
                ? t('chat.modelTierDisabledByAdministrator')
                : t('chat.modelTierNotConfigured'),
          },
        }
    }

    if (isBlank(effectiveApiKey) && !providerPreset.apiKeyOptional)
      return {
        focus: 'provider',
        notice: {
          tone: 'error',
          title: t('chat.preflightProviderTitle'),
          description: t('chat.preflightProviderMissingDescription'),
        },
      }

    if (
      providerManifest.validationKind === 'custom-adapter-source' &&
      isBlank(runtimeConfig?.adapter?.source ?? '')
    )
      return {
        focus: 'provider',
        notice: {
          tone: 'error',
          title: t('chat.preflightProviderTitle'),
          description: t('settings.adapterFileMissingValidation'),
        },
      }

    if (
      providerPreset.apiKeyOptional &&
      providerManifest.validationKind !== 'custom-adapter-source'
    )
      return { focus: 'provider' }

    const cachedValidation = getCachedProviderValidation(signature)
    let providerAvailable = cachedValidation?.status === 'valid'
    let providerMessage = cachedValidation?.message

    if (!cachedValidation) {
      const result = await validateProviderRuntimeConfig(
        {
          provider: effectiveProvider,
          enabled: true,
          apiKey: effectiveApiKey,
          baseURL: effectiveBaseURL,
          defaultModel: effectiveModel,
          adapter: runtimeConfig?.adapter,
        },
        {
          customAdapterMissing: t('settings.adapterFileMissingValidation'),
        }
      )

      providerAvailable = result.ok
      providerMessage = result.ok
        ? t('settings.providerValidationValid')
        : result.message || t('settings.providerValidationInvalid')
      rememberProviderValidation(
        signature,
        result.ok ? 'valid' : 'invalid',
        toNullable(providerMessage)
      )
    }

    const providerPreflight: ProviderPreflightResult = {
      focus: 'provider',
      notice: optionalWhenLazy(!providerAvailable, () => ({
        tone: 'error',
        title: t('chat.preflightProviderTitle'),
        description: providerMessage || t('chat.preflightProviderInvalidDescription'),
      })),
    }
    if (providerPreflight.notice) return providerPreflight

    return { focus: 'provider' }
  }, [
    config.apiKey,
    config.baseURL,
    config.model,
    config.provider,
    currentSession.selectedModel,
    currentSession.selectedProvider,
    currentSession.space,
    managedModel,
    providerRuntimeConfigs,
    t,
  ])

  return { validateProviderPreflight }
}
