import { useCallback } from 'react'

import { getDefaultProviderRuntimeConfig } from '@shared/constants/chat'
import {
  AgentSkillRoleIds,
  DefaultAgentSkillPriority,
  DefaultAgentSkillRoleId,
} from '@shared/constants/skills'
import { clampExecutionStepCount, clampTeamStepCount } from '@shared/constants/steps'
import type { Result } from '@shared/result'
import type {
  AgentExperienceMode,
  AgentProviderRuntimeConfig,
  AgentRoleId,
  AutoVerificationMode,
  MemoryEmbeddingConfig,
  OpenRouterRoutingConfig,
  SystemConfig,
  SystemDefaultEditorId,
  SystemGitConfig,
  SystemMemoryConfig,
  SystemProjectDiscoveryConfig,
  SystemSkillsConfig,
  TeamModelMatrix,
  TeamWorkerModelConfig,
  TeamWorkerType,
  ThinkingDepth,
} from '@shared/types'
import type { SystemConfigUpdater } from '@hooks/app/provider/appConfig.shared'

interface UseSystemConfigActionsOptions {
  runtimeConfig: SystemConfig
  persistConfig: (updater: SystemConfigUpdater) => Promise<Result<void>>
}

interface UseSystemConfigActionsReturn {
  setAgentExperienceMode: (mode: AgentExperienceMode) => Promise<Result<void>>
  setThinkingDepth: (strategy: ThinkingDepth) => Promise<Result<void>>
  setAutoVerificationMode: (mode: AutoVerificationMode) => Promise<Result<void>>
  setDefaultEditor: (editor: SystemDefaultEditorId) => Promise<Result<void>>
  setMaxSteps: (maxSteps: number) => Promise<Result<void>>
  setProjectDiscoveryConfig: (patch: Partial<SystemProjectDiscoveryConfig>) => Promise<Result<void>>
  setGitConfig: (patch: Partial<SystemGitConfig>) => Promise<Result<void>>
  setSkillsConfig: (skills: SystemSkillsConfig) => Promise<Result<void>>
  setOpenRouterConfig: (patch: Partial<OpenRouterRoutingConfig>) => Promise<Result<void>>
  setMemoryEmbeddingConfig: (patch: Partial<MemoryEmbeddingConfig>) => Promise<Result<void>>
  setMemoryConfig: (patch: Partial<SystemMemoryConfig>) => Promise<Result<void>>
  setTeamStepConfig: (patch: {
    teamMaxSteps?: number
    teamWorkerMaxSteps?: number
  }) => Promise<Result<void>>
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
  isToolEnabled: (toolName: string) => boolean
  setToolEnabled: (toolName: string, enabled: boolean) => Promise<Result<void>>
}

export function useSystemConfigActions({
  runtimeConfig,
  persistConfig,
}: UseSystemConfigActionsOptions): UseSystemConfigActionsReturn {
  const setAgentExperienceMode = useCallback(
    async (agentExperienceMode: AgentExperienceMode): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        agentExperienceMode,
      })),
    [persistConfig]
  )

  const setThinkingDepth = useCallback(
    async (thinkingDepth: ThinkingDepth): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        thinkingDepth,
      })),
    [persistConfig]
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

  const setMaxSteps = useCallback(
    async (maxSteps: number): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        maxSteps: clampExecutionStepCount(maxSteps),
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

  const setMemoryConfig = useCallback(
    async (patch: Partial<SystemMemoryConfig>): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        memory: {
          ...current.memory,
          ...patch,
        },
      })),
    [persistConfig]
  )

  const setTeamStepConfig = useCallback(
    async (patch: { teamMaxSteps?: number; teamWorkerMaxSteps?: number }): Promise<Result<void>> =>
      persistConfig((current) => ({
        ...current,
        teamMaxSteps: isNumber(patch.teamMaxSteps)
          ? clampTeamStepCount(patch.teamMaxSteps)
          : current.teamMaxSteps,
        teamWorkerMaxSteps: isNumber(patch.teamWorkerMaxSteps)
          ? clampTeamStepCount(patch.teamWorkerMaxSteps)
          : current.teamWorkerMaxSteps,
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

        if (isNumber(nextConfig.maxSteps)) {
          nextConfig.maxSteps = clampTeamStepCount(nextConfig.maxSteps)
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
    setAgentExperienceMode,
    setThinkingDepth,
    setAutoVerificationMode,
    setDefaultEditor,
    setGitConfig,
    setMaxSteps,
    setProjectDiscoveryConfig,
    setSkillsConfig,
    setOpenRouterConfig,
    setMemoryEmbeddingConfig,
    setMemoryConfig,
    setTeamStepConfig,
    setTeamModelMatrix,
    setTeamWorkerModelConfig,
    setProviderRuntimeConfig,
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
