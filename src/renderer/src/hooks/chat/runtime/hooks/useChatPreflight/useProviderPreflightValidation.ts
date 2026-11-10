/**
 * 预检切片：读取本地化、系统配置、聊天配置和当前会话模型，
 * 检查供应方密钥与运行时可达性。
 */

import { useCallback } from 'react'

import type { ChatNoticeMeta } from '@velaros-ai/ui/conversation'
import { isBlank, isEmpty, isFalse, optionalWhenLazy, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import {
  listDesktopModelProviderPresets,
  resolveDesktopProviderModel,
} from '@shared/DesktopModelCatalog'
import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@/hooks/chat/config/useChatConfig'
import { useChat } from '@/hooks/chat/runtime/hooks/useChat'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { useCloudManagedModelConfigs } from '@/runtime/account/CloudAccountContext'
import {
  getCloudManagedModelSelectionValue,
  getVelarManagedModelUseCase,
  parseCloudManagedModelOptionValue,
} from '@/utils/model/modelOptions.utils'
import {
  beginProviderValidation,
  getCachedProviderValidation,
  getProviderValidationSignature,
  getProviderValidationSignatureRevision,
  rememberProviderValidation,
  validateProviderRuntimeConfig,
} from '@/utils/model/providerValidation.utils'

interface ProviderPreflightResult {
  notice?: ChatNoticeMeta
  focus: 'provider'
}

export function useProviderPreflightValidation(): {
  validateProviderPreflight: () => Promise<ProviderPreflightResult>
} {
  const { t, locale } = useI18n()
  const { modelProvider } = useAppConfig()
  const { providerRuntimeConfigs } = modelProvider
  const { config, error } = useChatConfig()
  const { currentSession } = useChat()
  const managedModels = useCloudManagedModelConfigs()

  const validateProviderPreflight = useCallback(async (): Promise<ProviderPreflightResult> => {
    const effectiveProvider = currentSession.selectedProvider ?? config?.provider
    const providerPreset = listDesktopModelProviderPresets(providerRuntimeConfigs).find(
      (preset) => preset.id === effectiveProvider
    )
    const runtimeConfig = providerRuntimeConfigs.find((item) => item.provider === effectiveProvider)
    if (!modelProvider.isReady || !providerPreset || isFalse(runtimeConfig?.enabled))
      return {
        focus: 'provider',
        notice: {
          tone: 'error',
          title: t('chat.preflightProviderTitle'),
          description: !modelProvider.isReady
            ? modelProvider.issue
              ? translateAppErrorMessage(locale, modelProvider.issue.error)
              : t('errors.config.loading')
            : !effectiveProvider
              ? error
                ? translateAppErrorMessage(locale, error)
                : t('errors.config.loading')
              : t('errors.model.providerUnsupported'),
        },
      }
    const provider = providerPreset.id
    const isCurrentChatProvider = provider === config?.provider
    const effectiveApiKey = runtimeConfig?.apiKey || providerPreset.defaultApiKey || ''
    const effectiveBaseURL = runtimeConfig?.baseURL || ''
    const effectiveModel = resolveDesktopProviderModel(
      provider,
      currentSession.selectedModel ||
        (isCurrentChatProvider ? config!.model : '') ||
        runtimeConfig?.defaultModel ||
        '',
      providerRuntimeConfigs
    )
    const signature = getProviderValidationSignature(provider, effectiveApiKey, effectiveBaseURL)

    if (providerPreset.managedByCloud) {
      const managedModel = managedModels.find((entry) => entry.providerId === provider)
      if (!managedModel?.enabled || isEmpty(managedModel.models))
        return {
          focus: 'provider',
          notice: {
            tone: 'error',
            title: t('chat.preflightProviderTitle'),
            description: t('chat.modelTierDisabledByAdministrator'),
          },
        }
      const selectedManagedModelId = parseCloudManagedModelOptionValue(
        managedModel.providerId,
        getCloudManagedModelSelectionValue(
          managedModel,
          getVelarManagedModelUseCase(currentSession.space),
          currentSession.selectedModel
        )
      )
      const selectedManagedModel =
        managedModel.providerId === 'velaros'
          ? managedModel.routePolicy.models.find((model) => model.id === selectedManagedModelId)
          : managedModel.models.find((model) => model.id === selectedManagedModelId)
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

    if (providerPreset.apiKeyOptional) return { focus: 'provider' }

    const cachedValidation = getCachedProviderValidation(signature)
    let providerAvailable = cachedValidation?.status === 'valid'
    let providerMessage = cachedValidation?.message

    if (!cachedValidation || cachedValidation.status === 'checking') {
      const generation = beginProviderValidation(signature)
      try {
        const result = await validateProviderRuntimeConfig({
          provider,
          enabled: true,
          apiKey: effectiveApiKey,
          baseURL: effectiveBaseURL,
          defaultModel: effectiveModel,
          providerScript: providerPreset.providerScript,
        })

        providerAvailable = result.ok
        providerMessage = result.ok
          ? t('settings.providerValidationValid')
          : result.message || t('settings.providerValidationInvalid')
        // 本次预检仍返回自己的结果，但共享状态只接受当前票据，不能盖掉较新的手动校验。
        if (getProviderValidationSignatureRevision(signature) === generation)
          rememberProviderValidation(
            signature,
            result.ok ? 'valid' : 'invalid',
            toNullable(providerMessage)
          )
      } catch (error) {
        if (getProviderValidationSignatureRevision(signature) === generation)
          rememberProviderValidation(signature, 'invalid', AppError.getMessage(error))
        throw error
      }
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
    config,
    error,
    currentSession.selectedModel,
    currentSession.selectedProvider,
    currentSession.space,
    managedModels,
    modelProvider.isReady,
    modelProvider.issue,
    locale,
    providerRuntimeConfigs,
    t,
  ])

  return { validateProviderPreflight }
}
