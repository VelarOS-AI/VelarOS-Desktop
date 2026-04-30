import ElectronStoreImport from 'electron-store'
import {
  ChatProviderPresets,
  DefaultChatConfig,
  getChatProviderApiKeyEnv,
  getChatProviderPreset,
  getDefaultProviderRuntimeConfig,
  getResolvedProviderModel,
  isLegacyAirJellyBaseURL,
  normalizeChatBaseURLValue,
  resolveChatBaseURL,
} from '@shared/constants/chat'
import { DevOnlyGatewayProviderEnabled } from '@shared/constants/features'
import { MemoryConfig } from '@shared/constants/storage'
import { isSystemDefaultEditorId } from '@shared/constants/defaultEditor'
import {
  createDefaultTeamModelMatrix,
  TeamStrategyOrder,
  TeamWorkerOrder,
} from '@shared/constants/team'
import { normalizeExecutionStepCount } from '@shared/constants/steps'
import { ConfigKey, DefaultSystemConfig } from '@shared/constants/config'
import type {
  AgentProviderRuntimeConfig,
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
    const provider = this.resolveChatProviderForLoad(input, inputProvider)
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
        ? this.normalizeRuntimeBaseURL(
            provider,
            input?.baseURL || providerDefaults.baseURL,
            providerDefaults.baseURL
          )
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

  private resolveChatProviderForLoad(
    input: PersistedChatConfigInput | undefined,
    inputProvider: ChatProviderId | null
  ): ChatProviderId {
    if (!inputProvider) {
      return DefaultChatConfig.provider
    }

    return this.shouldMigrateDevelopmentChatProvider(input, inputProvider)
      ? DefaultChatConfig.provider
      : inputProvider
  }

  private shouldMigrateDevelopmentChatProvider(
    input: PersistedChatConfigInput | undefined,
    inputProvider: ChatProviderId
  ): boolean {
    if (!DevOnlyGatewayProviderEnabled || DefaultChatConfig.provider !== 'airjelly') {
      return false
    }

    if (inputProvider !== 'openrouter') {
      return false
    }

    const persistedBaseURL = input?.baseURL ?? ''
    if (!persistedBaseURL.isBlank && isLegacyAirJellyBaseURL(persistedBaseURL)) {
      return true
    }

    const openRouterDefaults = this.getProviderRuntimeDefaults('openrouter')
    const normalizedBaseURL = normalizeChatBaseURLValue(
      persistedBaseURL || openRouterDefaults.baseURL
    )
    const isDefaultBaseURL =
      normalizedBaseURL === normalizeChatBaseURLValue(openRouterDefaults.baseURL)
    const resolvedModel = getResolvedProviderModel(
      'openrouter',
      input?.model || openRouterDefaults.defaultModel
    )
    const persistedApiKey = input?.apiKey ?? ''
    const openRouterApiKeyEnv = getChatProviderApiKeyEnv('openrouter')
    const hasOpenRouterApiKeyFallback =
      persistedApiKey.isBlank && !!(openRouterApiKeyEnv && process.env[openRouterApiKeyEnv])

    return (
      persistedApiKey.isBlank &&
      !hasOpenRouterApiKeyFallback &&
      isDefaultBaseURL &&
      resolvedModel === openRouterDefaults.defaultModel
    )
  }

  private normalizeSystemConfig(
    input: PersistedSystemConfigInput,
    chatConfig: ChatConfig
  ): SystemConfig {
    return {
      agentExperienceMode: input?.agentExperienceMode ?? DefaultSystemConfig.agentExperienceMode,
      teamStrategy: input?.teamStrategy ?? DefaultSystemConfig.teamStrategy,
      autoVerificationMode: input?.autoVerificationMode ?? DefaultSystemConfig.autoVerificationMode,
      defaultEditor: isSystemDefaultEditorId(input?.defaultEditor)
        ? input.defaultEditor
        : DefaultSystemConfig.defaultEditor,
      maxSteps: normalizeExecutionStepCount(input?.maxSteps, DefaultSystemConfig.maxSteps),
      teamModelMatrix: this.normalizeTeamModelMatrix(input?.teamModelMatrix),
      disabledToolNames: this.normalizeStringList(input?.disabledToolNames),
      permissions: {
        allowShellEnvironmentRefresh:
          input?.permissions?.allowShellEnvironmentRefresh ??
          DefaultSystemConfig.permissions.allowShellEnvironmentRefresh,
        allowBackgroundCommandStart:
          input?.permissions?.allowBackgroundCommandStart ??
          DefaultSystemConfig.permissions.allowBackgroundCommandStart,
      },
      projectDiscovery: this.normalizeProjectDiscoveryConfig(input?.projectDiscovery),
      prompt: this.normalizePromptConfig(input?.prompt),
      providerRuntimeConfigs: this.normalizeProviderRuntimeConfigs(
        input?.providerRuntimeConfigs ?? [],
        chatConfig
      ),
      openRouter: this.normalizeOpenRouterConfig(input?.openRouter),
      memoryEmbedding: this.normalizeMemoryEmbeddingConfig(input?.memoryEmbedding),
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
      baseURL: this.normalizeRuntimeBaseURL(
        fallback.provider,
        input?.baseURL || fallback.baseURL,
        fallback.baseURL
      ),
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

  private normalizeRuntimeBaseURL(
    provider: ChatProviderId,
    baseURL: string,
    fallbackBaseURL: string
  ): string {
    if (
      DevOnlyGatewayProviderEnabled &&
      provider !== 'airjelly' &&
      !baseURL.isBlank &&
      isLegacyAirJellyBaseURL(baseURL)
    ) {
      return fallbackBaseURL
    }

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
