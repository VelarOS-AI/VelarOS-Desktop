import { useCallback } from 'react'
import type { ThinkingDepth } from '@velaros-ai/agent/protocol'
import { resolveRunProfileSelectionId } from '@velaros-ai/agent/protocol'
import { isBoolean, isNumber, isPresent, isUndefined } from '@velaros-ai/core'
import type { Result } from '@velaros-ai/core/result'
import type {
  AgentProviderRuntimeConfig,
  OpenRouterRoutingConfig,
} from '@velaros-ai/model/contracts'
import type { SystemDefaultEditorId } from '@velaros-ai/system/contracts'

import type {
  AuxiliaryModelTaskId,
  ContextSummarizerConfig,
  DesktopBrowserConfig,
  DesktopProjectDiscoveryConfig,
  DesktopProjectGitConfig,
  KnowledgeEmbeddingConfig,
  SystemAdvancedRuntimeConfig,
  SystemConfig,
  SystemMemoryConfig,
  SystemNotificationPermissionStatus,
  SystemRemoteHostConfig,
} from '@velaros/ipc'
import type { AuxiliaryModelConfig, ToggleableAuxiliaryModelTaskId } from '@velaros/ipc'

import { getDesktopDefaultProviderRuntimeConfig } from '@shared/model/DesktopModelCatalog'
import type {
  BrowserConfigUpdater,
  ProjectConfigUpdater,
  SystemConfigUpdater,
} from '@hooks/app/provider/appConfig.shared'
import type { SystemMemoryConfigPatch } from '@hooks/app/provider/appContext.shared'

interface UseAppConfigActionsOptions {
  runtimeConfig: SystemConfig
  persistConfig: (updater: SystemConfigUpdater) => Promise<Result<void>>
  persistProjectConfig: (updater: ProjectConfigUpdater) => Promise<Result<void>>
  persistBrowserConfig: (updater: BrowserConfigUpdater) => Promise<Result<void>>
}

interface UseAppConfigActionsReturn {
  setDefaultRunStrategy: (strategy: ThinkingDepth) => Promise<Result<void>>
  setAuxiliaryModelEnabled: (
    taskId: ToggleableAuxiliaryModelTaskId,
    enabled: boolean
  ) => Promise<Result<void>>
  setDefaultEditor: (editor: SystemDefaultEditorId) => Promise<Result<void>>
  setProjectDiscoveryConfig: (
    patch: Partial<DesktopProjectDiscoveryConfig>
  ) => Promise<Result<void>>
  setGitConfig: (patch: Partial<DesktopProjectGitConfig>) => Promise<Result<void>>
  setOpenRouterConfig: (patch: Partial<OpenRouterRoutingConfig>) => Promise<Result<void>>
  setKnowledgeEmbeddingConfig: (patch: Partial<KnowledgeEmbeddingConfig>) => Promise<Result<void>>
  setContextSummarizerConfig: (patch: Partial<ContextSummarizerConfig>) => Promise<Result<void>>
  setAuxiliaryModelConfig: (
    taskId: AuxiliaryModelTaskId,
    patch: Partial<AuxiliaryModelConfig>
  ) => Promise<Result<void>>
  setProviderRuntimeConfig: (
    provider: AgentProviderRuntimeConfig['provider'],
    patch: Partial<AgentProviderRuntimeConfig>
  ) => Promise<Result<void>>
  setBrowserConfig: (patch: Partial<DesktopBrowserConfig>) => Promise<Result<void>>
  setMemoryConfig: (patch: SystemMemoryConfigPatch) => Promise<Result<void>>
  setAdvancedRuntimeConfig: (patch: Partial<SystemAdvancedRuntimeConfig>) => Promise<Result<void>>
  setRemoteHostConfig: (patch: Partial<SystemRemoteHostConfig>) => Promise<Result<void>>
  isToolEnabled: (toolName: string) => boolean
  setToolEnabled: (toolName: string, enabled: boolean) => Promise<Result<void>>
}

export function useAppConfigActions({
  runtimeConfig,
  persistConfig,
  persistProjectConfig,
  persistBrowserConfig,
}: UseAppConfigActionsOptions): UseAppConfigActionsReturn {
  const setDefaultRunStrategy = useCallback(
    async (defaultRunStrategy: ThinkingDepth): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        thinkingDepth: defaultRunStrategy,
      })),
    [persistConfig]
  )

  /**
   * 辅助任务开关的**唯一**写路径。
   *
   * 思考翻译此前写的是 `system.autoTranslateThinking`（顶层字段），与任务表的 `enabled` 是
   * 同一件事的两个权威；现在只写任务表这一处，旧字段仅在归一化时被读一次做迁移。
   */
  const setAuxiliaryModelEnabled = useCallback(
    async (taskId: ToggleableAuxiliaryModelTaskId, enabled: boolean): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        auxiliaryModels: {
          ...current.auxiliaryModels,
          [taskId]: { ...current.auxiliaryModels[taskId], enabled },
        },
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
    async (patch: Partial<DesktopProjectDiscoveryConfig>): Promise<Result<void>> =>
      persistProjectConfig((current) => ({
        ...current,
        discovery: {
          ...current.discovery,
          ...patch,
          scanRoots: !isPresent(patch.scanRoots)
            ? current.discovery.scanRoots
            : normalizeStringList(patch.scanRoots),
          maxDepth: isNumber(patch.maxDepth)
            ? Math.max(0, Math.min(Math.round(patch.maxDepth), 12))
            : current.discovery.maxDepth,
          excludeNames: !isPresent(patch.excludeNames)
            ? current.discovery.excludeNames
            : normalizeStringList(patch.excludeNames),
        },
      })),
    [persistProjectConfig]
  )

  const setGitConfig = useCallback(
    async (patch: Partial<DesktopProjectGitConfig>): Promise<Result<void>> =>
      persistProjectConfig((current) => ({
        ...current,
        git: {
          ...current.git,
          ...patch,
          githubToken: patch.githubToken?.trim() ?? current.git.githubToken,
          privateKeyPath: patch.privateKeyPath?.trim() ?? current.git.privateKeyPath,
          sshKeyPath: patch.sshKeyPath?.trim() ?? current.git.sshKeyPath,
        },
      })),
    [persistProjectConfig]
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

  const setRemoteHostConfig = useCallback(
    async (patch: Partial<SystemRemoteHostConfig>): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        remoteHost: {
          ...current.remoteHost,
          ...patch,
          label: isUndefined(patch.label) ? current.remoteHost.label : patch.label.trim(),
          url: isUndefined(patch.url) ? current.remoteHost.url : patch.url.trim(),
          pairingCode: isUndefined(patch.pairingCode)
            ? current.remoteHost.pairingCode
            : patch.pairingCode.trim(),
        },
      })),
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
    setAuxiliaryModelEnabled,
    setDefaultEditor,
    setGitConfig,
    setProjectDiscoveryConfig,
    setOpenRouterConfig,
    setKnowledgeEmbeddingConfig,
    setContextSummarizerConfig,
    setAuxiliaryModelConfig,
    setProviderRuntimeConfig,
    setBrowserConfig,
    setMemoryConfig,
    setAdvancedRuntimeConfig,
    setRemoteHostConfig,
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
