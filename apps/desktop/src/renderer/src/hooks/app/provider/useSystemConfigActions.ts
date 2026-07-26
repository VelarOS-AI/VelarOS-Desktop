import { useCallback } from 'react'
import { isArray, isBoolean, isNumber, isPresent, isUndefined } from '@velaros-ai/core'
import { resolveRunProfileSelectionId } from '@velaros-ai/core/constants/typedFieldAsserts'
import type { Result } from '@velaros-ai/core/result'
import type { ThinkingDepth } from '@velaros-ai/core/types'
import type { AgentProviderRuntimeConfig, OpenRouterRoutingConfig } from '@velaros-ai/model-runtime/contracts'
import type { SystemDefaultEditorId } from '@velaros-ai/system-tools/contracts'

import type {
  AuxiliaryModelTaskId,
  ContextSummarizerConfig,
  KnowledgeEmbeddingConfig,
  SystemAdvancedRuntimeConfig,
  SystemBrowserConfig,
  SystemConfig,
  SystemGitConfig,
  SystemMemoryConfig,
  SystemNotificationPermissionStatus,
  SystemProactiveCompanionConfig,
  SystemProjectDiscoveryConfig,
  TeamModelMatrix,
  TeamWorkerModelConfig,
  TeamWorkerType,
} from '@velaros/ipc'
import type { AuxiliaryModelConfig } from '@velaros/ipc'

import { getDesktopDefaultProviderRuntimeConfig } from '@shared/model/DesktopModelCatalog'
import type { SystemConfigUpdater } from '@hooks/app/provider/appConfig.shared'
import type { SystemMemoryConfigPatch } from '@hooks/app/provider/appContext.shared'

interface UseSystemConfigActionsOptions {
  runtimeConfig: SystemConfig
  persistConfig: (updater: SystemConfigUpdater) => Promise<Result<void>>
}

export interface UseSystemConfigActionsReturn {
  setDefaultRunStrategy: (strategy: ThinkingDepth) => Promise<Result<void>>
  setAutoTranslateThinking: (enabled: boolean) => Promise<Result<void>>
  setDefaultEditor: (editor: SystemDefaultEditorId) => Promise<Result<void>>
  setProjectDiscoveryConfig: (patch: Partial<SystemProjectDiscoveryConfig>) => Promise<Result<void>>
  setGitConfig: (patch: Partial<SystemGitConfig>) => Promise<Result<void>>
  setOpenRouterConfig: (patch: Partial<OpenRouterRoutingConfig>) => Promise<Result<void>>
  setKnowledgeEmbeddingConfig: (patch: Partial<KnowledgeEmbeddingConfig>) => Promise<Result<void>>
  setContextSummarizerConfig: (patch: Partial<ContextSummarizerConfig>) => Promise<Result<void>>
  setAuxiliaryModelConfig: (
    taskId: AuxiliaryModelTaskId,
    patch: Partial<AuxiliaryModelConfig>
  ) => Promise<Result<void>>
  setTeamModelMatrix: (teamModelMatrix: TeamModelMatrix) => Promise<Result<void>>
  setTeamWorkerModelConfig: (
    strategy: ThinkingDepth,
    workerType: TeamWorkerType,
    patch: Partial<TeamWorkerModelConfig>
  ) => Promise<Result<void>>
  setProviderRuntimeConfig: (
    provider: AgentProviderRuntimeConfig['provider'],
    patch: Partial<AgentProviderRuntimeConfig>
  ) => Promise<Result<void>>
  setBrowserConfig: (patch: Partial<SystemBrowserConfig>) => Promise<Result<void>>
  setMemoryConfig: (patch: SystemMemoryConfigPatch) => Promise<Result<void>>
  setProactiveCompanionConfig: (
    patch: Partial<SystemProactiveCompanionConfig>
  ) => Promise<Result<void>>
  setAdvancedRuntimeConfig: (patch: Partial<SystemAdvancedRuntimeConfig>) => Promise<Result<void>>
  isToolEnabled: (toolName: string) => boolean
  setToolEnabled: (toolName: string, enabled: boolean) => Promise<Result<void>>
}

export function useSystemConfigActions({
  runtimeConfig,
  persistConfig,
}: UseSystemConfigActionsOptions): UseSystemConfigActionsReturn {
  const setDefaultRunStrategy = useCallback(
    async (defaultRunStrategy: ThinkingDepth): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        thinkingDepth: defaultRunStrategy,
      })),
    [persistConfig]
  )

  const setAutoTranslateThinking = useCallback(
    async (autoTranslateThinking: boolean): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        autoTranslateThinking,
      })),
    [persistConfig]
  )

  const setDefaultEditor = useCallback(
    async (defaultEditor: SystemDefaultEditorId): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        defaultEditor,
      })),
    [persistConfig]
  )

  const setProjectDiscoveryConfig = useCallback(
    async (patch: Partial<SystemProjectDiscoveryConfig>): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        projectDiscovery: {
          ...current.projectDiscovery,
          ...patch,
          scanRoots: !isPresent(patch.scanRoots)
            ? current.projectDiscovery.scanRoots
            : normalizeStringList(patch.scanRoots),
          maxDepth: isNumber(patch.maxDepth)
            ? Math.max(0, Math.min(Math.round(patch.maxDepth), 12))
            : current.projectDiscovery.maxDepth,
          excludeNames: !isPresent(patch.excludeNames)
            ? current.projectDiscovery.excludeNames
            : normalizeStringList(patch.excludeNames),
        },
      })),
    [persistConfig]
  )

  const setGitConfig = useCallback(
    async (patch: Partial<SystemGitConfig>): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        git: {
          ...current.git,
          ...patch,
          githubToken: patch.githubToken?.trim() ?? current.git.githubToken,
          privateKeyPath: patch.privateKeyPath?.trim() ?? current.git.privateKeyPath,
          sshKeyPath: patch.sshKeyPath?.trim() ?? current.git.sshKeyPath,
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

  const setKnowledgeEmbeddingConfig = useCallback(
    async (patch: Partial<KnowledgeEmbeddingConfig>): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        knowledgeEmbedding: {
          ...current.knowledgeEmbedding,
          ...patch,
          model: isUndefined(patch.model) ? current.knowledgeEmbedding.model : patch.model.trim(),
        },
      })),
    [persistConfig]
  )

  const setContextSummarizerConfig = useCallback(
    async (patch: Partial<ContextSummarizerConfig>): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        contextSummarizer: {
          ...current.contextSummarizer,
          ...patch,
          model: isUndefined(patch.model) ? current.contextSummarizer.model : patch.model.trim(),
        },
      })),
    [persistConfig]
  )

  const setAuxiliaryModelConfig = useCallback(
    async (
      taskId: AuxiliaryModelTaskId,
      patch: Partial<AuxiliaryModelConfig>
    ): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        auxiliaryModels: {
          ...current.auxiliaryModels,
          [taskId]: {
            ...current.auxiliaryModels[taskId],
            ...patch,
            model: isUndefined(patch.model)
              ? current.auxiliaryModels[taskId].model
              : patch.model.trim(),
          },
        },
      })),
    [persistConfig]
  )

  const setTeamModelMatrix = useCallback(
    async (teamModelMatrix: TeamModelMatrix): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        teamModelMatrix,
      })),
    [persistConfig]
  )

  const setTeamWorkerModelConfig = useCallback(
    async (
      strategy: ThinkingDepth,
      workerType: TeamWorkerType,
      patch: Partial<TeamWorkerModelConfig>
    ): Promise<Result<void>> =>
      persistConfig((current) => {
        const currentConfig = current.teamModelMatrix[strategy][workerType]
        const nextConfig = {
          ...currentConfig,
          ...patch,
        }

        if (nextConfig.provider === 'auto') {
          nextConfig.model = ''
        }

        if (isArray(nextConfig.allowedModels)) {
          nextConfig.allowedModels = normalizeStringList(nextConfig.allowedModels)
        }

        return {
          ...current,
          teamModelMatrix: {
            ...current.teamModelMatrix,
            [strategy]: {
              ...current.teamModelMatrix[strategy],
              [workerType]: nextConfig,
            },
          },
        }
      }),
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
    async (patch: Partial<SystemBrowserConfig>): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        browser: {
          ...current.browser,
          ...patch,
          searchEngine:
            patch.searchEngine === 'google' || patch.searchEngine === 'bing'
              ? patch.searchEngine
              : current.browser.searchEngine,
        },
      })),
    [persistConfig]
  )

  const setMemoryConfig = useCallback(
    async (patch: SystemMemoryConfigPatch): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        memory: {
          ...current.memory,
          ...patch,
          capture: {
            ...current.memory.capture,
            ...patch.capture,
          },
        } satisfies SystemMemoryConfig,
      })),
    [persistConfig]
  )

  const setProactiveCompanionConfig = useCallback(
    async (patch: Partial<SystemProactiveCompanionConfig>): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        proactiveCompanion: {
          ...current.proactiveCompanion,
          ...patch,
        },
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
            runProfileOverride: resolveRunProfileSelectionId(
              patch.runProfileOverride,
              current.advancedRuntime.runProfileOverride,
              'advancedRuntime.runProfileOverride'
            ),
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

  const isToolEnabled = useCallback(
    (toolName: string): boolean => !runtimeConfig.disabledToolNames.includes(toolName),
    [runtimeConfig.disabledToolNames]
  )

  const setToolEnabled = useCallback(
    async (toolName: string, enabled: boolean): Promise<Result<void>> =>
      persistConfig((current) => {
        const disabledToolNames = enabled
          ? current.disabledToolNames.filter((name) => name !== toolName)
          : [...current.disabledToolNames, toolName].filter(
              (name, index, names) => names.indexOf(name) === index
            )

        return {
          ...current,
          disabledToolNames,
        }
      }),
    [persistConfig]
  )

  return {
    setDefaultRunStrategy,
    setAutoTranslateThinking,
    setDefaultEditor,
    setGitConfig,
    setProjectDiscoveryConfig,
    setOpenRouterConfig,
    setKnowledgeEmbeddingConfig,
    setContextSummarizerConfig,
    setAuxiliaryModelConfig,
    setTeamModelMatrix,
    setTeamWorkerModelConfig,
    setProviderRuntimeConfig,
    setBrowserConfig,
    setMemoryConfig,
    setProactiveCompanionConfig,
    setAdvancedRuntimeConfig,
    isToolEnabled,
    setToolEnabled,
  }
}

function normalizeStringList(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter((value) => !!value))]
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
