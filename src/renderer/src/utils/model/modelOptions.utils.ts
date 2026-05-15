import {
  AirJellyAutoModelId,
  isOpenRouterCompatibleProvider,
  OpenRouterFreeModelId,
} from '@shared/constants/modelCatalog'
import type { ChatProviderId } from '@shared/types'
import type { MessageKey } from '@/i18n/messages'

export interface ModelSelectOption {
  value: string
  label: string
  description?: string
}

export interface BuildComposerModelOptionsArgs {
  provider: ChatProviderId
  defaultModel: string
  selectedModel: string
  options: ModelSelectOption[]
}

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

export function createModelSelectOption(
  provider: ChatProviderId,
  model: string,
  t: Translate
): ModelSelectOption {
  if (isOpenRouterCompatibleProvider(provider) && model === OpenRouterFreeModelId) {
    return {
      value: model,
      label: t('settings.openRouterFreeDebugLabel'),
      description: t('settings.openRouterFreeDebugHint'),
    }
  }

  return {
    value: model,
    label: model,
  }
}

export function buildComposerModelOptions({
  provider,
  defaultModel,
  selectedModel,
  options,
}: BuildComposerModelOptionsArgs): ModelSelectOption[] {
  const resolvedSelectedModel =
    selectedModel.trim() || (provider === 'airjelly' ? defaultModel.trim() : '')

  if (
    provider !== 'airjelly' ||
    resolvedSelectedModel.isBlank ||
    resolvedSelectedModel === AirJellyAutoModelId
  ) {
    return options
  }

  return [
    {
      value: resolvedSelectedModel,
      label: resolvedSelectedModel,
    },
    ...options.filter(
      (option) => option.value !== resolvedSelectedModel && option.value !== AirJellyAutoModelId
    ),
  ]
}
