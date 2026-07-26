import { isBlank, isFalse } from '@velaros-ai/core'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  ProviderModelCatalog,
} from '@velaros-ai/model-runtime/contracts'

import {
  getDesktopModelProviderPreset,
  getDesktopProviderModelLabel,
  getDesktopVisibleProviderModels,
} from '@shared/model/DesktopModelCatalog'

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
  optionsState: { readonly disabled?: boolean; readonly description?: string } = {},
  providerRuntimeConfigs: AgentProviderRuntimeConfig[] = []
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
    label: label?.trim() || getDesktopProviderModelLabel(provider, trimmed, providerRuntimeConfigs),
    ...optionsState,
  })
}

export function buildProviderSuggestedModelOptions({
  provider,
  currentModel,
  catalog,
  providerRuntimeConfigs = [],
}: {
  provider: ChatProviderId
  currentModel: string
  catalog: Nullable<ProviderModelCatalog>
  providerRuntimeConfigs?: AgentProviderRuntimeConfig[]
}): ProviderSuggestedModelOption[] {
  const options: ProviderSuggestedModelOption[] = []
  const seen = new Set<string>()

  appendModelOption(options, seen, provider, currentModel, undefined, {}, providerRuntimeConfigs)

  getDesktopVisibleProviderModels(
    provider,
    getDesktopModelProviderPreset(provider, providerRuntimeConfigs).modelSuggestions,
    providerRuntimeConfigs
  ).forEach((model) => {
    appendModelOption(options, seen, provider, model, undefined, {}, providerRuntimeConfigs)
  })

  if (catalog?.provider !== provider) return options

  catalog.models.forEach((entry) => {
    appendModelOption(
      options,
      seen,
      provider,
      entry.id,
      entry.label,
      {
        disabled: isFalse(entry.available),
      },
      providerRuntimeConfigs
    )
  })

  return options
}
