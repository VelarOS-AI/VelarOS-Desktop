import { useCallback } from 'react'
import type {
  AuxiliaryModelTaskId,
  DesktopBrowserConfig,
  SystemAdvancedRuntimeConfig,
  SystemMemoryConfig,
  SystemNotificationPermissionStatus,
} from '@velaros/ipc'

import { isBoolean } from '@velaros-ai/core'
import type { Result } from '@velaros-ai/core/result'
import type {
  AgentProviderRuntimeConfig,
  OpenRouterRoutingConfig,
} from '@velaros-ai/model/contracts'

import { getDesktopDefaultProviderRuntimeConfig } from '@shared/model/DesktopModelCatalog'
import type {
  BrowserConfigUpdater,
  SystemConfigUpdater,
} from '@/hooks/app/provider/appConfig.shared'
import type { SystemMemoryConfigPatch } from '@/hooks/app/provider/appContext.shared'

interface UseAppConfigActionsOptions {
  persistConfig: (updater: SystemConfigUpdater) => Promise<Result<void>>
  persistBrowserConfig: (updater: BrowserConfigUpdater) => Promise<Result<void>>
}

interface UseAppConfigActionsReturn {
  setAuxiliaryModelEnabled: (
    taskId: AuxiliaryModelTaskId,
    enabled: boolean
  ) => Promise<Result<void>>
  setOpenRouterConfig: (patch: Partial<OpenRouterRoutingConfig>) => Promise<Result<void>>
  setProviderRuntimeConfig: (
    provider: AgentProviderRuntimeConfig['provider'],
    patch: Partial<AgentProviderRuntimeConfig>
  ) => Promise<Result<void>>
  setBrowserConfig: (patch: Partial<DesktopBrowserConfig>) => Promise<Result<void>>
  setMemoryConfig: (patch: SystemMemoryConfigPatch) => Promise<Result<void>>
  setAdvancedRuntimeConfig: (patch: Partial<SystemAdvancedRuntimeConfig>) => Promise<Result<void>>
}

export function useAppConfigActions({
  persistConfig,
  persistBrowserConfig,
}: UseAppConfigActionsOptions): UseAppConfigActionsReturn {
  /** 辅助任务开关的唯一写路径。 */
  const setAuxiliaryModelEnabled = useCallback(
    async (taskId: AuxiliaryModelTaskId, enabled: boolean): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        auxiliaryModels: {
          ...current.auxiliaryModels,
          [taskId]: { ...current.auxiliaryModels[taskId], enabled },
        },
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
      provider: AgentProviderRuntimeConfig['provider'],
      patch: Partial<AgentProviderRuntimeConfig>
    ): Promise<Result<void>> =>
      persistConfig((current) => {
        const existingConfig = current.providerRuntimeConfigs.find(
          (item) => item.provider === provider
        )
        const nextProviderConfig: AgentProviderRuntimeConfig = {
          ...(existingConfig ??
            getDesktopDefaultProviderRuntimeConfig(provider, current.providerRuntimeConfigs)),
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
        searchEngine:
          patch.searchEngine === 'google' || patch.searchEngine === 'bing'
            ? patch.searchEngine
            : current.searchEngine,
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
    async (patch: Partial<SystemAdvancedRuntimeConfig>): Promise<Result<void>> =>
      persistConfig((current) => {
        const systemNotificationsPermissionStatus = normalizeSystemNotificationPermissionStatus(
          patch.systemNotificationsPermissionStatus,
          current.advancedRuntime.systemNotificationsPermissionStatus
        )
        const requestedSystemNotificationsEnabled = isBoolean(patch.systemNotificationsEnabled)
          ? patch.systemNotificationsEnabled
          : current.advancedRuntime.systemNotificationsEnabled

        return {
          ...current,
          advancedRuntime: {
            ...current.advancedRuntime,
            ...patch,
            workspaceSandboxEnabled: isBoolean(patch.workspaceSandboxEnabled)
              ? patch.workspaceSandboxEnabled
              : current.advancedRuntime.workspaceSandboxEnabled,
            systemNotificationsEnabled:
              requestedSystemNotificationsEnabled &&
              systemNotificationsPermissionStatus === 'granted',
            systemNotificationsPermissionStatus,
            permissionConfirmationMode:
              patch.permissionConfirmationMode ??
              current.advancedRuntime.permissionConfirmationMode,
          },
        }
      }),
    [persistConfig]
  )

  return {
    setAuxiliaryModelEnabled,
    setOpenRouterConfig,
    setProviderRuntimeConfig,
    setBrowserConfig,
    setMemoryConfig,
    setAdvancedRuntimeConfig,
  }
}

function normalizeSystemNotificationPermissionStatus(
  value: unknown,
  fallback: SystemNotificationPermissionStatus
): SystemNotificationPermissionStatus {
  switch (value) {
    case 'granted':
    case 'denied':
    case 'unknown':
      return value
    default:
      return fallback
  }
}
