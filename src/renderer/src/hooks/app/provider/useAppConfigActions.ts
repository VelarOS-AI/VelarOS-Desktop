import { useCallback } from 'react'
import type { AuxiliaryModelConfig, DesktopBrowserConfig, SystemMemoryConfig } from '@velaros/ipc'

import { isFunction } from '@velaros-ai/velaros/core'
import type { Result } from '@velaros-ai/velaros/core/result'
import type { OpenRouterRoutingConfig } from '@velaros-ai/velaros/model/contracts'

import {
  desktopProviderProtocol,
  getDesktopDefaultProviderRuntimeConfig,
  type ProviderConnection,
} from '@shared/DesktopModelCatalog'
import type {
  BrowserConfigUpdater,
  SystemConfigUpdater,
} from '@/hooks/app/provider/appConfig.shared'
import type {
  AdvancedRuntimeConfigPatch,
  SystemMemoryConfigPatch,
} from '@/hooks/app/provider/appContext.shared'

interface UseAppConfigActionsOptions {
  persistConfig: (updater: SystemConfigUpdater) => Promise<Result<void>>
  persistBrowserConfig: (updater: BrowserConfigUpdater) => Promise<Result<void>>
}

interface UseAppConfigActionsReturn {
  setAuxiliaryModelConfig: (patch: Partial<AuxiliaryModelConfig>) => Promise<Result<void>>
  setOpenRouterConfig: (patch: Partial<OpenRouterRoutingConfig>) => Promise<Result<void>>
  setProviderRuntimeConfig: (
    provider: ProviderConnection['provider'],
    patch: Nullable<Partial<ProviderConnection>>
  ) => Promise<Result<void>>
  setBrowserConfig: (patch: Partial<DesktopBrowserConfig>) => Promise<Result<void>>
  setMemoryConfig: (patch: SystemMemoryConfigPatch) => Promise<Result<void>>
  setAdvancedRuntimeConfig: (patch: AdvancedRuntimeConfigPatch) => Promise<Result<void>>
}

export function useAppConfigActions({
  persistConfig,
  persistBrowserConfig,
}: UseAppConfigActionsOptions): UseAppConfigActionsReturn {
  const setAuxiliaryModelConfig = useCallback(
    async (patch: Partial<AuxiliaryModelConfig>): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        auxiliaryModel: { ...current.auxiliaryModel, ...patch },
      })),
    [persistConfig]
  )

  const setOpenRouterConfig = useCallback(
    async (patch: Partial<OpenRouterRoutingConfig>): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        openRouter: {
          ...current.openRouter,
          ...patch,
        },
      })),
    [persistConfig]
  )

  const setProviderRuntimeConfig = useCallback(
    async (
      provider: ProviderConnection['provider'],
      patch: Nullable<Partial<ProviderConnection>>
    ): Promise<Result<void>> =>
      persistConfig((current) => {
        const protocol = desktopProviderProtocol(provider)
        if (!patch)
          return {
            ...current,
            providerRuntimeConfigs: current.providerRuntimeConfigs.filter(
              (item) => item.provider !== provider || provider === protocol
            ),
          }
        const existingConfig = current.providerRuntimeConfigs.find(
          (item) => item.provider === provider
        )
        const nextProviderConfig: ProviderConnection = {
          ...(existingConfig ??
            getDesktopDefaultProviderRuntimeConfig(protocol, current.providerRuntimeConfigs)),
          ...patch,
          provider,
        }
        const providerRuntimeConfigs = existingConfig
          ? current.providerRuntimeConfigs.map((item) =>
              item.provider === provider ? nextProviderConfig : item
            )
          : [...current.providerRuntimeConfigs, nextProviderConfig]

        return {
          ...current,
          providerRuntimeConfigs,
        }
      }),
    [persistConfig]
  )

  const setBrowserConfig = useCallback(
    async (patch: Partial<DesktopBrowserConfig>): Promise<Result<void>> =>
      persistBrowserConfig((current) => ({
        ...current,
        ...patch,
      })),
    [persistBrowserConfig]
  )

  const setMemoryConfig = useCallback(
    async (patch: SystemMemoryConfigPatch): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        memory: { ...current.memory, ...patch } satisfies SystemMemoryConfig,
      })),
    [persistConfig]
  )

  const setAdvancedRuntimeConfig = useCallback(
    async (patch: AdvancedRuntimeConfigPatch): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        advancedRuntime: {
          ...current.advancedRuntime,
          ...(isFunction(patch) ? patch(current.advancedRuntime) : patch),
        },
      })),
    [persistConfig]
  )

  return {
    setAuxiliaryModelConfig,
    setOpenRouterConfig,
    setProviderRuntimeConfig,
    setBrowserConfig,
    setMemoryConfig,
    setAdvancedRuntimeConfig,
  }
}
