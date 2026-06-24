import { useCallback } from 'react'

import { getDefaultProviderRuntimeConfig } from '@velaros/core/constants/chat'
import {
  AgentSkillRoleIds,
  DefaultAgentSkillPriority,
  DefaultAgentSkillRoleId,
} from '@velaros/core/constants/skills'
import { resolveRunProfileSelectionId } from '@velaros/core/constants/typedFieldAsserts'
import type { Result } from '@velaros/core/result'
import type {
  AgentProviderRuntimeConfig,
  AgentRoleId,
  AutoVerificationMode,
  AuxiliaryModelConfig,
  AuxiliaryModelTaskId,
  ContextSummarizerConfig,
  MemoryEmbeddingConfig,
  OpenRouterRoutingConfig,
  ReasoningLanguagePreference,
  SystemAdvancedRuntimeConfig,
  SystemBrowserConfig,
  SystemConfig,
  SystemDefaultEditorId,
  SystemGitConfig,
  SystemProjectDiscoveryConfig,
  SystemSkillsConfig,
  TeamModelMatrix,
  TeamWorkerModelConfig,
  TeamWorkerType,
  ThinkingDepth,
} from '@velaros/core/types'

import type { SystemConfigUpdater } from '@hooks/app/provider/appConfig.shared'

interface UseSystemConfigActionsOptions {
  runtimeConfig: SystemConfig
  persistConfig: (updater: SystemConfigUpdater) => Promise<Result<void>>
}

export interface UseSystemConfigActionsReturn {
  setDefaultRunStrategy: (strategy: ThinkingDepth) => Promise<Result<void>>
  setThinkingConfig: (
    patch: Partial<{
      autoTranslateThinking: boolean
      reasoningLanguage: ReasoningLanguagePreference
    }>
  ) => Promise<Result<void>>
  setAutoTranslateThinking: (enabled: boolean) => Promise<Result<void>>
  setAutoVerificationMode: (mode: AutoVerificationMode) => Promise<Result<void>>
  setDefaultEditor: (editor: SystemDefaultEditorId) => Promise<Result<void>>
  setProjectDiscoveryConfig: (patch: Partial<SystemProjectDiscoveryConfig>) => Promise<Result<void>>
  setGitConfig: (patch: Partial<SystemGitConfig>) => Promise<Result<void>>
  setSkillsConfig: (skills: SystemSkillsConfig) => Promise<Result<void>>
  setOpenRouterConfig: (patch: Partial<OpenRouterRoutingConfig>) => Promise<Result<void>>
  setMemoryEmbeddingConfig: (patch: Partial<MemoryEmbeddingConfig>) => Promise<Result<void>>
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

  const setThinkingConfig = useCallback(
    async (
      patch: Partial<{
        autoTranslateThinking: boolean
        reasoningLanguage: ReasoningLanguagePreference
      }>
    ): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        autoTranslateThinking: isBoolean(patch.autoTranslateThinking)
          ? patch.autoTranslateThinking
          : current.autoTranslateThinking,
        reasoningLanguage:
          patch.reasoningLanguage === 'auto' ||
          patch.reasoningLanguage === 'zh' ||
          patch.reasoningLanguage === 'en'
            ? patch.reasoningLanguage
            : current.reasoningLanguage,
      })),
    [persistConfig]
  )

  const setAutoTranslateThinking = useCallback(
    async (autoTranslateThinking: boolean): Promise<Result<void>> =>
      setThinkingConfig({ autoTranslateThinking }),
    [setThinkingConfig]
  )

  const setAutoVerificationMode = useCallback(
    async (autoVerificationMode: AutoVerificationMode): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        autoVerificationMode,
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

  const setSkillsConfig = useCallback(
    async (skills: SystemSkillsConfig): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        skills: normalizeSkillsConfig(skills),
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

  const setMemoryEmbeddingConfig = useCallback(
    async (patch: Partial<MemoryEmbeddingConfig>): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        memoryEmbedding: {
          ...current.memoryEmbedding,
          ...patch,
          model: isUndefined(patch.model) ? current.memoryEmbedding.model : patch.model.trim(),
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
          ...(existingConfig ?? getDefaultProviderRuntimeConfig(provider)),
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

  const setAdvancedRuntimeConfig = useCallback(
    async (patch: Partial<SystemAdvancedRuntimeConfig>): Promise<Result<void>> =>
      persistConfig((current) => {
        const contextAttentionRouterMode =
          patch.contextAttentionRouterMode === 'off' ||
          patch.contextAttentionRouterMode === 'shadow' ||
          patch.contextAttentionRouterMode === 'guarded' ||
          patch.contextAttentionRouterMode === 'active'
            ? patch.contextAttentionRouterMode
            : isBoolean(patch.contextAttentionRouterEnabled)
              ? patch.contextAttentionRouterEnabled
                ? 'guarded'
                : 'off'
              : current.advancedRuntime.contextAttentionRouterMode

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
            autoMemoryEnabled: isBoolean(patch.autoMemoryEnabled)
              ? patch.autoMemoryEnabled
              : current.advancedRuntime.autoMemoryEnabled,
            workspaceSandboxEnabled: isBoolean(patch.workspaceSandboxEnabled)
              ? patch.workspaceSandboxEnabled
              : current.advancedRuntime.workspaceSandboxEnabled,
            contextAttentionRouterEnabled: contextAttentionRouterMode !== 'off',
            contextAttentionRouterMode,
            permissionConfirmationMode:
              patch.permissionConfirmationMode ?? current.advancedRuntime.permissionConfirmationMode,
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
    setThinkingConfig,
    setAutoTranslateThinking,
    setAutoVerificationMode,
    setDefaultEditor,
    setGitConfig,
    setProjectDiscoveryConfig,
    setSkillsConfig,
    setOpenRouterConfig,
    setMemoryEmbeddingConfig,
    setContextSummarizerConfig,
    setAuxiliaryModelConfig,
    setTeamModelMatrix,
    setTeamWorkerModelConfig,
    setProviderRuntimeConfig,
    setBrowserConfig,
    setAdvancedRuntimeConfig,
    isToolEnabled,
    setToolEnabled,
  }
}

function normalizeStringList(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter((value) => !!value))]
}

function normalizeSkillsConfig(skills: SystemSkillsConfig): SystemSkillsConfig {
  const knownRoleIds = new Set<AgentRoleId>(AgentSkillRoleIds)
  const entries = skills.entries
    .map((skill) => {
      const roleIds = normalizeStringList(skill.roleIds).filter((roleId): roleId is AgentRoleId =>
        knownRoleIds.has(roleId as AgentRoleId)
      )

      return {
        ...skill,
        label: skill.label.trim(),
        description: skill.description.trim(),
        roleIds: !roleIds.isEmpty ? roleIds : [DefaultAgentSkillRoleId],
        priority:
          Number.isFinite(skill.priority) && Number.isInteger(skill.priority)
            ? skill.priority
            : DefaultAgentSkillPriority,
        markdown: skill.markdown.trim(),
      }
    })
    .filter((skill) => !skill.id.isBlank && !skill.label.isBlank && !skill.markdown.isBlank)

  return {
    entries,
  }
}
