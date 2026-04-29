import {
  isOpenRouterCompatibleProvider,
  OpenRouterFreeModelId,
} from '@shared/constants/modelCatalog'
import type { ChatProviderId } from '@shared/types'
import type { MessageKey } from '@/i18n'

export interface ModelSelectOption {
  value: string
  label: string
  description?: string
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
