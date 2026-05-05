import ElectronStoreImport from 'electron-store'
import {
  ChatProviderPresets,
  DefaultChatConfig,
  getChatProviderApiKeyEnv,
  getChatProviderPreset,
  getDefaultProviderRuntimeConfig,
  getResolvedProviderModel,
  resolveChatBaseURL,
} from '@shared/constants/chat'
import { MemoryConfig } from '@shared/constants/storage'
import { isSystemDefaultEditorId } from '@shared/constants/defaultEditor'
import {
  createDefaultTeamModelMatrix,
  TeamStrategyOrder,
  TeamWorkerOrder,
} from '@shared/constants/team'
import { normalizeExecutionStepCount } from '@shared/constants/steps'
import { ConfigKey, DefaultSystemConfig } from '@shared/constants/config'
import {
  AgentSkillRoleIds,
  DefaultAgentSkillPriority,
  DefaultAgentSkillRoleId,
} from '@shared/constants/skills'
import type {
  AgentRoleId,
  AgentExperienceMode,
  AgentProviderRuntimeConfig,
  AgentSkillConfig,
  ChatConfig,
  ChatProviderId,
  SystemConfig,
  TeamModelMatrix,
  TeamModelProviderTarget,
  TeamWorkerModelConfig,
} from '@shared/types'
import { storagePathService } from '../core/PathService'
import { PersistedConfigStoreSchema, type PersistedConfigStoreInput } from './configSchemas'

const KnownProviderIds = new Set(ChatProviderPresets.map((preset) => preset.id))
const ElectronStoreCtor: typeof ElectronStoreImport =
  (
    ElectronStoreImport as typeof ElectronStoreImport & {
      default?: typeof ElectronStoreImport
    }
  ).default ?? ElectronStoreImport

type PersistedChatConfigInput = PersistedConfigStoreInput['chat']
type PersistedSystemConfigInput = PersistedConfigStoreInput['system']
type PersistedProjectDiscoveryConfigInput =
  NonNullable<PersistedSystemConfigInput>['projectDiscovery']
type PersistedSkillsConfigInput = NonNullable<PersistedSystemConfigInput>['skills']
type PersistedPromptConfigInput = NonNullable<PersistedSystemConfigInput>['prompt']
type PersistedOpenRouterRoutingConfigInput = NonNullable<PersistedSystemConfigInput>['openRouter']
type PersistedMemoryEmbeddingConfigInput =
  NonNullable<PersistedSystemConfigInput>['memoryEmbedding']
type PersistedTeamModelMatrixInput = NonNullable<
  NonNullable<PersistedSystemConfigInput>['teamModelMatrix']
>
type PersistedProviderRuntimeConfigInput = NonNullable<
  NonNullable<PersistedSystemConfigInput>['providerRuntimeConfigs']
>[number]

export interface ConfigStoreShape {
  [ConfigKey.CHAT]: ChatConfig
  [ConfigKey.SYSTEM]: SystemConfig
}

class ConfigStore {
  private readonly log = Log.tag('ConfigStore')
  private readonly configDir: string
  private readonly store: ElectronStoreImport<PersistedConfigStoreInput>

  constructor() {
    this.configDir = storagePathService.getConfigDir()
    this.store = new ElectronStoreCtor<PersistedConfigStoreInput>({
      accessPropertiesByDotNotation: false,
      clearInvalidConfig: false,
      cwd: this.configDir,
      name: 'settings',
    })
  }

  readStore(): ConfigStoreShape {
    try {
      const parsed = this.readPersistedStore()
      const normalized = this.normalizeStore(parsed)

      if (this.hasNormalizationChanges(parsed, normalized)) {
        this.writeStore(normalized)
      }

      return this.cloneValue(normalized)
    } catch (error) {
      this.log.warn('failed to read config, using defaults', error)
      return this.getDefaultStore()
    }
  }

  writeStore(store: ConfigStoreShape): void {
    storagePathService.getConfigDir()
    this.store.store = this.toPersistedStore(store)
  }

  getChatConfig(): ChatConfig {
    return this.readStore().chat
  }

  getSystemConfig(): SystemConfig {
    return this.readStore().system
  }

  private readPersistedStore(): PersistedConfigStoreInput {
    return PersistedConfigStoreSchema.parse(
      this.cloneValue(this.store.store)
    ) as PersistedConfigStoreInput
  }

  private hasNormalizationChanges(
    parsed: PersistedConfigStoreInput,
    normalized: ConfigStoreShape
  ): boolean {
    return this.serializeValue(parsed) !== this.serializeValue(normalized)
  }

  private getDefaultStore(): ConfigStoreShape {
    return {
      chat: this.getDefaultChatConfig(),
      system: this.getDefaultSystemConfig(),
    }
  }

  private getDefaultChatConfig(): ChatConfig {
    const provider = DefaultChatConfig.provider
    const providerDefaults = this.getProviderRuntimeDefaults(provider)

    return {
      ...DefaultChatConfig,
      provider,
      apiKey: this.resolveApiKey(provider, DefaultChatConfig.apiKey),
      baseURL: providerDefaults.baseURL,
      model: providerDefaults.defaultModel,
    }
  }

  private getDefaultSystemConfig(): SystemConfig {
    return {
      ...DefaultSystemConfig,
      providerRuntimeConfigs: this.getDefaultProviderRuntimeConfigs(),
    }
  }

  private normalizeStore(input: PersistedConfigStoreInput): ConfigStoreShape {
    const chat = this.normalizeChatConfig(input.chat)
    const system = this.normalizeSystemConfig(input.system, chat)

    return {
      chat,
      system,
    }
  }

  private normalizeChatConfig(input?: PersistedChatConfigInput): ChatConfig {
    const inputProvider = this.normalizeProviderId(input?.provider)
    const provider = inputProvider ?? DefaultChatConfig.provider
    const providerDefaults = this.getProviderRuntimeDefaults(provider)
    const shouldUsePersistedFields = inputProvider === provider

    return {
      provider,
      apiKey: this.resolveApiKey(
        provider,
        shouldUsePersistedFields
          ? (input?.apiKey ?? DefaultChatConfig.apiKey)
          : DefaultChatConfig.apiKey
      ),
      baseURL: shouldUsePersistedFields
        ? this.normalizeRuntimeBaseURL(provider, input?.baseURL || providerDefaults.baseURL)
        : providerDefaults.baseURL,
      model: getResolvedProviderModel(
        provider,
        shouldUsePersistedFields
          ? input?.model || providerDefaults.defaultModel
          : providerDefaults.defaultModel
      ),
      systemPromptAppend: input?.systemPromptAppend ?? DefaultChatConfig.systemPromptAppend,
    }
  }

  private normalizeSystemConfig(
    input: PersistedSystemConfigInput,
    chatConfig: ChatConfig
  ): SystemConfig {
    return {
      agentExperienceMode: this.normalizeAgentExperienceMode(input?.agentExperienceMode),
      teamStrategy: input?.teamStrategy ?? DefaultSystemConfig.teamStrategy,
      autoVerificationMode: input?.autoVerificationMode ?? DefaultSystemConfig.autoVerificationMode,
      defaultEditor: isSystemDefaultEditorId(input?.defaultEditor)
        ? input.defaultEditor
        : DefaultSystemConfig.defaultEditor,
      maxSteps: normalizeExecutionStepCount(input?.maxSteps, DefaultSystemConfig.maxSteps),
      teamModelMatrix: this.normalizeTeamModelMatrix(input?.teamModelMatrix),
      disabledToolNames: this.normalizeStringList(input?.disabledToolNames),
      permissions: {
        allowFullAccess:
          input?.permissions?.allowFullAccess ?? DefaultSystemConfig.permissions.allowFullAccess,
        allowShellEnvironmentRefresh:
          input?.permissions?.allowShellEnvironmentRefresh ??
          DefaultSystemConfig.permissions.allowShellEnvironmentRefresh,
        allowBackgroundCommandStart:
          input?.permissions?.allowBackgroundCommandStart ??
          DefaultSystemConfig.permissions.allowBackgroundCommandStart,
      },
      projectDiscovery: this.normalizeProjectDiscoveryConfig(input?.projectDiscovery),
      skills: this.normalizeSkillsConfig(input?.skills),
      prompt: this.normalizePromptConfig(input?.prompt),
      providerRuntimeConfigs: this.normalizeProviderRuntimeConfigs(
        input?.providerRuntimeConfigs ?? [],
        chatConfig
      ),
      openRouter: this.normalizeOpenRouterConfig(input?.openRouter),
      memoryEmbedding: this.normalizeMemoryEmbeddingConfig(input?.memoryEmbedding),
    }
  }

  private normalizeAgentExperienceMode(mode: string | undefined): AgentExperienceMode {
    switch (mode) {
      case 'team':
        return 'team'
      case 'solo':
        return 'solo'
      default:
        return DefaultSystemConfig.agentExperienceMode
    }
  }

  private normalizeTeamModelMatrix(input?: PersistedTeamModelMatrixInput): TeamModelMatrix {
    const defaults = createDefaultTeamModelMatrix()
    const matrix = {} as TeamModelMatrix

    TeamStrategyOrder.forEach((strategy) => {
      const strategyInput = input?.[strategy]
      matrix[strategy] = {} as TeamModelMatrix[typeof strategy]

      TeamWorkerOrder.forEach((workerType) => {
        matrix[strategy][workerType] = this.normalizeTeamWorkerModelConfig(
          defaults[strategy][workerType],
          strategyInput?.[workerType]
        )
      })
    })

    return matrix
  }

  private normalizeTeamWorkerModelConfig(
    fallback: TeamWorkerModelConfig,
    input:
      | { provider?: string; model?: string; allowedModels?: string[]; maxSteps?: number }
      | undefined
  ): TeamWorkerModelConfig {
    const provider = this.normalizeTeamModelProviderTarget(input?.provider) ?? fallback.provider

    return {
      provider,
      model: provider === 'auto' ? '' : (input?.model?.trim() ?? fallback.model),
      allowedModels:
        input?.allowedModels === undefined
          ? [...fallback.allowedModels]
          : this.normalizeStringList(input.allowedModels),
      maxSteps: normalizeExecutionStepCount(input?.maxSteps, fallback.maxSteps),
    }
  }

  private normalizeTeamModelProviderTarget(
    value: string | undefined
  ): TeamModelProviderTarget | null {
    if (value === 'auto' || value === 'chat-config') {
      return value
    }

    return this.normalizeProviderId(value)
  }

  private getDefaultProviderRuntimeConfigs(): AgentProviderRuntimeConfig[] {
    return DefaultSystemConfig.providerRuntimeConfigs.map((config) =>
      this.applyApiKeyFallback(config)
    )
  }

  private normalizeProviderRuntimeConfigs(
    providerRuntimeConfigs: PersistedProviderRuntimeConfigInput[],
    chatConfig: Pick<ChatConfig, 'provider' | 'apiKey' | 'baseURL' | 'model'>
  ): AgentProviderRuntimeConfig[] {
    const fallbackConfigs = this.getDefaultProviderRuntimeConfigs()
    const matchedByProvider = this.createProviderRuntimeConfigMap(providerRuntimeConfigs)

    return fallbackConfigs.map((fallback) => {
      return this.normalizeProviderRuntimeConfig(
        fallback,
        matchedByProvider.get(fallback.provider),
        chatConfig
      )
    })
  }

  private createProviderRuntimeConfigMap(
    providerRuntimeConfigs: PersistedProviderRuntimeConfigInput[]
  ): Map<ChatProviderId, PersistedProviderRuntimeConfigInput> {
    const matchedByProvider = new Map<ChatProviderId, PersistedProviderRuntimeConfigInput>()

    providerRuntimeConfigs.forEach((item) => {
      const providerId = this.normalizeProviderId(item.provider)
      if (providerId) {
        matchedByProvider.set(providerId, item)
      }
    })

    return matchedByProvider
  }

  private normalizeProviderRuntimeConfig(
    fallback: AgentProviderRuntimeConfig,
    input: PersistedProviderRuntimeConfigInput | undefined,
    chatConfig: Pick<ChatConfig, 'provider' | 'apiKey' | 'baseURL' | 'model'>
  ): AgentProviderRuntimeConfig {
    const baseConfig = this.applyApiKeyFallback({
      ...fallback,
      enabled:
        fallback.provider === chatConfig.provider
          ? true
          : typeof input?.enabled === 'boolean'
            ? input.enabled
            : fallback.enabled,
      apiKey: input?.apiKey ?? fallback.apiKey,
      baseURL: this.normalizeRuntimeBaseURL(fallback.provider, input?.baseURL || fallback.baseURL),
      defaultModel: getResolvedProviderModel(
        fallback.provider,
        input?.defaultModel || fallback.defaultModel
      ),
    })

    if (baseConfig.provider !== chatConfig.provider) {
      return baseConfig
    }

    return this.applyApiKeyFallback({
      ...baseConfig,
      apiKey: baseConfig.apiKey || chatConfig.apiKey,
      baseURL: chatConfig.baseURL || baseConfig.baseURL,
      defaultModel: getResolvedProviderModel(
        baseConfig.provider,
        chatConfig.model || baseConfig.defaultModel
      ),
    })
  }

  private normalizeProviderId(providerId?: string | null): ChatProviderId | null {
    if (typeof providerId !== 'string' || providerId.isBlank) {
      return null
    }

    return KnownProviderIds.has(providerId as ChatProviderId)
      ? (providerId as ChatProviderId)
      : null
  }

  private normalizeRuntimeBaseURL(provider: ChatProviderId, baseURL: string): string {
    return resolveChatBaseURL({
      provider,
      baseURL,
    })
  }

  private normalizeProjectDiscoveryConfig(
    input: PersistedProjectDiscoveryConfigInput
  ): SystemConfig['projectDiscovery'] {
    return {
      scanRoots: this.normalizeStringList(input?.scanRoots),
      maxDepth: this.normalizeProjectDiscoveryMaxDepth(input?.maxDepth),
      excludeNames: this.normalizeStringList(input?.excludeNames),
    }
  }

  private normalizeSkillsConfig(input: PersistedSkillsConfigInput): SystemConfig['skills'] {
    const entries = new Map<string, AgentSkillConfig>()

    for (const item of input?.entries ?? []) {
      const markdown = item.markdown.trim()
      const label = item.label.trim()
      if (markdown.isBlank || label.isBlank) {
        continue
      }

      const roleIds = this.normalizeSkillRoleIds(item.roleIds)
      if (!roleIds.length) {
        continue
      }

      const id = this.normalizeSkillId(item.id, label)
      if (!id) {
        continue
      }

      entries.set(id, {
        id,
        label,
        description: item.description.trim(),
        enabled: item.enabled,
        roleIds,
        priority:
          typeof item.priority === 'number' && Number.isFinite(item.priority)
            ? item.priority
            : DefaultAgentSkillPriority,
        markdown,
        updatedAt: item.updatedAt ?? Date.now(),
      })
    }

    return {
      entries: [...entries.values()].sort(
        (left, right) => left.priority - right.priority || left.id.localeCompare(right.id)
      ),
    }
  }

  private normalizeSkillRoleIds(values: string[] | undefined): AgentRoleId[] {
    const knownRoleIds = new Set<AgentRoleId>(AgentSkillRoleIds)
    const roleIds = this.normalizeStringList(values).filter((roleId): roleId is AgentRoleId =>
      knownRoleIds.has(roleId as AgentRoleId)
    )

    return roleIds.length ? roleIds : [DefaultAgentSkillRoleId]
  }

  private normalizeSkillId(id: string | undefined, label: string): string | null {
    const normalizedId = id?.trim()
    if (normalizedId && !normalizedId.isBlank) {
      return normalizedId
    }

    const readable = label
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48)

    return readable ? `global:${readable}` : null
  }

  private normalizePromptConfig(input: PersistedPromptConfigInput): SystemConfig['prompt'] {
    const overrides = new Map<string, SystemConfig['prompt']['segmentOverrides'][number]>()

    for (const item of input?.segmentOverrides ?? []) {
      const id = item.id.trim()
      if (!id) {
        continue
      }

      overrides.set(id, {
        id,
        enabled: item.enabled,
        reason: item.reason?.trim() || null,
        updatedAt: item.updatedAt ?? Date.now(),
      })
    }

    return {
      segmentOverrides: [...overrides.values()],
    }
  }

  private normalizeOpenRouterConfig(
    input: PersistedOpenRouterRoutingConfigInput
  ): SystemConfig['openRouter'] {
    return {
      useFreeModelsForDebug:
        input?.useFreeModelsForDebug ?? DefaultSystemConfig.openRouter.useFreeModelsForDebug,
    }
  }

  private normalizeMemoryEmbeddingConfig(
    input: PersistedMemoryEmbeddingConfigInput
  ): SystemConfig['memoryEmbedding'] {
    return {
      provider: DefaultSystemConfig.memoryEmbedding.provider,
      model: input?.model?.trim() ?? DefaultSystemConfig.memoryEmbedding.model,
    }
  }

  private normalizeStringList(values?: string[]): string[] {
    return [...new Set((values ?? []).filter((value) => !value.isBlank))]
  }

  private normalizeProjectDiscoveryMaxDepth(maxDepth?: number): number {
    if (typeof maxDepth !== 'number' || !Number.isFinite(maxDepth)) {
      return DefaultSystemConfig.projectDiscovery.maxDepth
    }

    return Math.max(0, Math.min(Math.round(maxDepth), 12))
  }

  private cloneValue<T>(value: T): T {
    return structuredClone(value)
  }

  private serializeValue(value: unknown): string {
    return JSON.stringify(value)
  }

  private toPersistedStore(store: ConfigStoreShape): PersistedConfigStoreInput {
    return PersistedConfigStoreSchema.parse(this.cloneValue(store)) as PersistedConfigStoreInput
  }

  private getProviderRuntimeDefaults(provider: ChatProviderId): AgentProviderRuntimeConfig {
    return getDefaultProviderRuntimeConfig(provider)
  }

  private applyApiKeyFallback<T extends { provider: ChatProviderId; apiKey: string }>(
    config: T
  ): T {
    return {
      ...config,
      apiKey: this.resolveApiKey(config.provider, config.apiKey),
    }
  }

  private resolveApiKey(provider: ChatProviderId, apiKey: string): string {
    if (!apiKey.isBlank) {
      return apiKey
    }

    const preset = getChatProviderPreset(provider)
    const envName = getChatProviderApiKeyEnv(provider)
    return envName ? process.env[envName] || preset.defaultApiKey || '' : preset.defaultApiKey || ''
  }
}

export { ConfigStore }
