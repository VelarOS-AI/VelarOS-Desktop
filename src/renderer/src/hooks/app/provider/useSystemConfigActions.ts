import { useCallback } from 'react'

import { getDefaultProviderRuntimeConfig } from '@shared/constants/chat'
import {
  AgentSkillRoleIds,
  DefaultAgentSkillPriority,
  DefaultAgentSkillRoleId,
} from '@shared/constants/skills'
import { clampExecutionStepCount } from '@shared/constants/steps'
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
  SystemMemoryConfig,
  SystemPermissionConfig,
  SystemProjectDiscoveryConfig,
  SystemSkillsConfig,
  TeamModelMatrix,
  TeamStrategy,
  TeamWorkerModelConfig,
  TeamWorkerType,
} from '@shared/types'
import type { SystemConfigUpdater } from '@hooks/app/provider/appConfig.shared'

interface UseSystemConfigActionsOptions {
  runtimeConfig: SystemConfig
  persistConfig: (updater: SystemConfigUpdater) => Promise<Result<void>>
}

interface UseSystemConfigActionsReturn {
  setAgentExperienceMode: (mode: AgentExperienceMode) => Promise<Result<void>>
  setTeamStrategy: (strategy: TeamStrategy) => Promise<Result<void>>
  setAutoVerificationMode: (mode: AutoVerificationMode) => Promise<Result<void>>
  setDefaultEditor: (editor: SystemDefaultEditorId) => Promise<Result<void>>
  setMaxSteps: (maxSteps: number) => Promise<Result<void>>
  setProjectDiscoveryConfig: (patch: Partial<SystemProjectDiscoveryConfig>) => Promise<Result<void>>
  setSkillsConfig: (skills: SystemSkillsConfig) => Promise<Result<void>>
  setOpenRouterConfig: (patch: Partial<OpenRouterRoutingConfig>) => Promise<Result<void>>
  setMemoryEmbeddingConfig: (patch: Partial<MemoryEmbeddingConfig>) => Promise<Result<void>>
  setMemoryConfig: (patch: Partial<SystemMemoryConfig>) => Promise<Result<void>>
  setTeamModelMatrix: (teamModelMatrix: TeamModelMatrix) => Promise<Result<void>>
  setTeamWorkerModelConfig: (
    strategy: TeamStrategy,
    workerType: TeamWorkerType,
    patch: Partial<TeamWorkerModelConfig>
  ) => Promise<Result<void>>
  setPermission: <K extends keyof SystemPermissionConfig>(
    key: K,
    enabled: SystemPermissionConfig[K]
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
    async (agentExperienceMode: AgentExperienceMode): Promise<Result<void>> => persistConfig((current) => ({
        ...current,
        agentExperienceMode,
      })),
    [persistConfig]
  )

  const setTeamStrategy = useCallback(
    async (teamStrategy: TeamStrategy): Promise<Result<void>> => persistConfig((current) => ({
        ...current,
        teamStrategy,
      })),
    [persistConfig]
  )

  const setAutoVerificationMode = useCallback(
    async (autoVerificationMode: AutoVerificationMode): Promise<Result<void>> => persistConfig((current) => ({
        ...current,
        autoVerificationMode,
      })),
    [persistConfig]
  )

  const setDefaultEditor = useCallback(
    async (defaultEditor: SystemDefaultEditorId): Promise<Result<void>> => persistConfig((current) => ({
        ...current,
        defaultEditor,
      })),
    [persistConfig]
  )

  const setMaxSteps = useCallback(
    async (maxSteps: number): Promise<Result<void>> => persistConfig((current) => ({
        ...current,
        maxSteps: clampExecutionStepCount(maxSteps),
      })),
    [persistConfig]
  )

  const setProjectDiscoveryConfig = useCallback(
    async (patch: Partial<SystemProjectDiscoveryConfig>): Promise<Result<void>> => persistConfig((current) => ({
        ...current,
        projectDiscovery: {
          ...current.projectDiscovery,
          ...patch,
          scanRoots:
            patch.scanRoots === undefined
              ? current.projectDiscovery.scanRoots
              : normalizeStringList(patch.scanRoots),
          maxDepth:
            typeof patch.maxDepth === 'number'
              ? Math.max(0, Math.min(Math.round(patch.maxDepth), 12))
              : current.projectDiscovery.maxDepth,
          excludeNames:
            patch.excludeNames === undefined
              ? current.projectDiscovery.excludeNames
              : normalizeStringList(patch.excludeNames),
        },
      })),
    [persistConfig]
  )

  const setSkillsConfig = useCallback(
    async (skills: SystemSkillsConfig): Promise<Result<void>> => persistConfig((current) => ({
        ...current,
        skills: normalizeSkillsConfig(skills),
      })),
    [persistConfig]
  )

  const setOpenRouterConfig = useCallback(
    async (patch: Partial<OpenRouterRoutingConfig>): Promise<Result<void>> => persistConfig((current) => ({
        ...current,
        openRouter: {
          ...current.openRouter,
          ...patch,
        },
      })),
    [persistConfig]
  )

  const setMemoryEmbeddingConfig = useCallback(
    async (patch: Partial<MemoryEmbeddingConfig>): Promise<Result<void>> => persistConfig((current) => ({
        ...current,
        memoryEmbedding: {
          ...current.memoryEmbedding,
          ...patch,
          provider: 'auto',
          model: patch.model === undefined ? current.memoryEmbedding.model : patch.model.trim(),
        },
      })),
    [persistConfig]
  )

  const setMemoryConfig = useCallback(
    async (patch: Partial<SystemMemoryConfig>): Promise<Result<void>> => persistConfig((current) => ({
        ...current,
        memory: {
          ...current.memory,
          ...patch,
        },
      })),
    [persistConfig]
  )

  const setTeamModelMatrix = useCallback(
    async (teamModelMatrix: TeamModelMatrix): Promise<Result<void>> => persistConfig((current) => ({
        ...current,
        teamModelMatrix,
      })),
    [persistConfig]
  )

  const setTeamWorkerModelConfig = useCallback(
    async (
      strategy: TeamStrategy,
      workerType: TeamWorkerType,
      patch: Partial<TeamWorkerModelConfig>
    ): Promise<Result<void>> => persistConfig((current) => {
        const currentConfig = current.teamModelMatrix[strategy][workerType]
        const nextConfig = {
          ...currentConfig,
          ...patch,
        }

        if (nextConfig.provider === 'auto') {
          nextConfig.model = ''
        }

        if (Array.isArray(nextConfig.allowedModels)) {
          nextConfig.allowedModels = normalizeStringList(nextConfig.allowedModels)
        }

        if (typeof nextConfig.maxSteps === 'number') {
          nextConfig.maxSteps = clampExecutionStepCount(nextConfig.maxSteps)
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

  const setPermission = useCallback(
    async <K extends keyof SystemPermissionConfig>(
      key: K,
      enabled: SystemPermissionConfig[K]
    ): Promise<Result<void>> => persistConfig((current) => ({
        ...current,
        permissions: {
          ...current.permissions,
          [key]: enabled,
        },
      })),
    [persistConfig]
  )

  const setProviderRuntimeConfig = useCallback(
    async (
      provider: AgentProviderRuntimeConfig['provider'],
      patch: Partial<AgentProviderRuntimeConfig>
    ): Promise<Result<void>> => persistConfig((current) => {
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
    async (toolName: string, enabled: boolean): Promise<Result<void>> => persistConfig((current) => {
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
    setTeamStrategy,
    setAutoVerificationMode,
    setDefaultEditor,
    setMaxSteps,
    setProjectDiscoveryConfig,
    setSkillsConfig,
    setOpenRouterConfig,
    setMemoryEmbeddingConfig,
    setMemoryConfig,
    setTeamModelMatrix,
    setTeamWorkerModelConfig,
    setPermission,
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
