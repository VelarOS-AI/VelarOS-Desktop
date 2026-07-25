import { isBlank, isFalse } from '@velaros-ai/core'
import {
  getModelProviderManifest,
  getProviderModelLabel,
  getVisibleProviderModels,
} from '@velaros-ai/core/constants/chat'
import type { ChatProviderId, ProviderModelCatalog } from '@velaros-ai/core/types'

export interface ProviderSuggestedModelOption {
  value: string
  label: string
  description?: string
  disabled?: boolean
}

function appendModelOption(
  options: ProviderSuggestedModelOption[],
  seen: Set<string>,
  provider: ChatProviderId,
  value: string,
  label?: string,
  optionsState: { readonly disabled?: boolean; readonly description?: string } = {}
): void {
  const trimmed = value.trim()
  if (isBlank(trimmed)) return

  if (seen.has(trimmed)) {
    const existing = options.find((option) => option.value === trimmed)
    if (!existing) return
    existing.label = label?.trim() || existing.label
    Object.assign(existing, optionsState)
    return
  }

  seen.add(trimmed)
  options.push({
    value: trimmed,
    label: label?.trim() || getProviderModelLabel(provider, trimmed),
    ...optionsState,
  })
}

export function buildProviderSuggestedModelOptions({
  provider,
  currentModel,
  catalog,
}: {
  provider: ChatProviderId
  currentModel: string
  catalog: Nullable<ProviderModelCatalog>
}): ProviderSuggestedModelOption[] {
  const options: ProviderSuggestedModelOption[] = []
  const seen = new Set<string>()

  appendModelOption(options, seen, provider, currentModel)

  getVisibleProviderModels(provider, getModelProviderManifest(provider).modelSuggestions).forEach(
    (model) => {
      appendModelOption(options, seen, provider, model)
    }
  )

  if (catalog?.provider !== provider) return options

  catalog.models.forEach((entry) => {
    appendModelOption(options, seen, provider, entry.id, entry.label, {
      disabled: isFalse(entry.available),
    })
  })

  return options
}
