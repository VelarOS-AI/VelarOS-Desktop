import {
  isArray,
  isBlank,
  isBoolean,
  isFalse,
  isFiniteNumber,
  isNotUndefined,
  isPlainObject,
  isPresent,
  isString,
  isTrue,
  toNullable,
} from '@velaros-ai/core'
import {
  assertThinkingDepth,
  resolveRunProfileSelectionId,
} from '@velaros-ai/core/constants/typedFieldAsserts'
import {
  type AgentProviderAdapterConfig,
  type AgentProviderRuntimeConfig,
  type ChatProviderId,
  type ModelProviderCollection,
  OllamaProviderId,
  resolveOllamaBaseURL,
  resolveOllamaChatModel,
} from '@velaros-ai/model'

import type {
  DesktopBrowserConfig,
  DesktopProjectConfig,
  ModSettingsValuesByMod,
  SystemConfig,
  TeamModelMatrix,
  TeamModelProviderTarget,
  TeamWorkerModelConfig,
} from '@velaros/ipc'
import type { ChatConfig } from '@velaros/ipc'
import { type ConfigKey } from '@velaros/ipc'

import { isAppResourcePluginId } from '@shared/constants/appResourcePlugins'
import {
  DefaultBrowserConfig,
  DefaultChatConfig,
  DefaultProjectConfig,
  DefaultSystemConfig,
} from '@shared/constants/config'
import {
  isSystemDefaultEditorId,
  SystemDefaultEditorSystemId,
} from '@shared/constants/defaultEditor'
import {
  createDefaultTeamModelMatrix,
  TeamWorkerOrder,
  ThinkingDepthOrder,
} from '@shared/constants/team'

import { LatestConfigSchemaVersion } from './migrations'
import { type PersistedConfigStoreInput, PersistedConfigStoreSchema } from './Schema'

type PersistedChatConfigInput = PersistedConfigStoreInput['chat']
type PersistedSystemConfigInput = PersistedConfigStoreInput['system']
type PersistedProjectConfigInput = PersistedConfigStoreInput['project']
type PersistedProjectDiscoveryConfigInput = NonNullable<PersistedProjectConfigInput>['discovery']
type PersistedGitConfigInput = NonNullable<PersistedProjectConfigInput>['git']
type PersistedPromptConfigInput = NonNullable<PersistedSystemConfigInput>['prompt']
type PersistedOpenRouterRoutingConfigInput = NonNullable<PersistedSystemConfigInput>['openRouter']
type PersistedKnowledgeEmbeddingConfigInput =
  NonNullable<PersistedSystemConfigInput>['knowledgeEmbedding']
type PersistedContextSummarizerConfigInput =
  NonNullable<PersistedSystemConfigInput>['contextSummarizer']
type PersistedAuxiliaryModelConfigsInput =
  NonNullable<PersistedSystemConfigInput>['auxiliaryModels']
type PersistedBrowserConfigInput = PersistedConfigStoreInput['browser']
type PersistedAppResourcePluginConfigInput =
  NonNullable<PersistedSystemConfigInput>['appResourcePlugins']
type PersistedRealtimeAudioConfigInput = NonNullable<PersistedSystemConfigInput>['realtimeAudio']
type PersistedMemoryConfigInput = NonNullable<PersistedSystemConfigInput>['memory']
type PersistedProactiveCompanionConfigInput =
  NonNullable<PersistedSystemConfigInput>['proactiveCompanion']
type PersistedAdvancedRuntimeConfigInput =
  NonNullable<PersistedSystemConfigInput>['advancedRuntime']
type PersistedTeamModelMatrixInput = NonNullable<
  NonNullable<PersistedSystemConfigInput>['teamModelMatrix']
>
type PersistedProviderRuntimeConfigInput = NonNullable<
  NonNullable<PersistedSystemConfigInput>['providerRuntimeConfigs']
>[number]
type PersistedMcpServersConfigInput = NonNullable<PersistedSystemConfigInput>['mcpServers']

/** WS2 阶段 C 账本读开关三态守卫（非法/缺省交由调用方回落默认 verify）。 */
function isSessionLedgerReadMode(value: unknown): value is SystemConfig['sessionLedgerRead'] {
  return value === 'off' || value === 'verify' || value === 'authoritative'
}

/**
 * mod 设置分片的归一化：只做形态兜底，**不碰内容**。
 *
 * 宽容解析铁律（形态宽容 / 语义零宽容）在持久层的落法——分片整体不是对象就回落空容器，
 * 单个 mod 的分片不是对象就跳过那一个（不牵连其余 mod）；能认出是对象的，键值**逐字保留**，
 * 包括当前没有任何字段声明认领的孤儿值。
 */
function normalizeModSettingsShards(
  input: PersistedConfigStoreInput['mods']
): ModSettingsValuesByMod {
  if (!isPlainObject(input)) return {}
  const shards: Record<string, Readonly<Record<string, unknown>>> = {}
  for (const [modId, shard] of Object.entries(input)) {
    if (!isPlainObject(shard)) continue
    shards[modId] = shard as Readonly<Record<string, unknown>>
  }
  return shards
}

/** 主进程内部使用的完整配置形状。 */
export interface ConfigStoreShape {
  [ConfigKey.CHAT]: ChatConfig
  [ConfigKey.SYSTEM]: SystemConfig
  [ConfigKey.PROJECT]: DesktopProjectConfig
  [ConfigKey.BROWSER]: DesktopBrowserConfig
  /**
   * mod 设置值分片：`mods.<modId>.<key>`。
   *
   * **必须原样穿过归一化**：`normalizeStore` 的返回值就是写回磁盘的内容，这里少带一个键，
   * 停用 mod 的值就会在下一次隐性写回时被抹掉——那正是 §3.7「orphaned-but-preserved」
   * 明令禁止的事。值一律 `unknown`，归一化不碰内容，只保证容器存在。
   */
  mods: ModSettingsValuesByMod
  /** 已应用到的配置迁移游标（见 config/migrations）。 */
  configSchemaVersion: number
}

/**
 * 配置归一化器。
 *
 * 负责把磁盘上的宽松配置转换成当前版本强类型配置：
 * 补默认值、过滤未知 provider/role、规范模型矩阵、从环境变量补 API Key。
 */
class ConfigNormalizer {
  constructor(private readonly providerCollection: ModelProviderCollection) {}

  /** 返回默认配置。 */
  get defaultStore(): ConfigStoreShape {
    return {
      chat: this.defaultChatConfig,
      system: this.defaultSystemConfig,
      project: DefaultProjectConfig,
      browser: DefaultBrowserConfig,
      mods: {},
      configSchemaVersion: LatestConfigSchemaVersion,
    }
  }

  /** 归一化完整配置。 */
  public normalizeStore(input: PersistedConfigStoreInput): ConfigStoreShape {
    const persistedDynamicProviderIds = this.collectPersistedDynamicProviderIds(input.system)
    const chat = this.normalizeChatConfig(input.chat)
    const system = this.normalizeSystemConfig(input.system, chat, persistedDynamicProviderIds)
    const project = this.normalizeProjectConfig(input.project)
    const browser = this.normalizeBrowserConfig(input.browser)

    return {
      chat,
      system,
      project,
      browser,
      // 原样透传：归一化对 mod 分片的内容零意见，只保证容器存在（见 ConfigStoreShape.mods）。
      mods: normalizeModSettingsShards(input.mods),
      configSchemaVersion:
        typeof input.configSchemaVersion === 'number'
          ? input.configSchemaVersion
          : LatestConfigSchemaVersion,
    }
  }

  /**
   * 从持久化 providerRuntimeConfigs 收集 provider-script 动态 provider id。
   *
   * 插件注入的 provider（如 airjelly）在插件运行时启动后才进入静态清单，而 ConfigStore
   * 的首次读取发生在插件注册之前。磁盘上带 providerScript 清单的行就是该 provider 存在的
   * 持久化证据——归一化不得因“此刻查不到”把用户选择重置回默认 provider 并写回磁盘
   * （那等于永久删掉用户的模型选择）。
   */
  private collectPersistedDynamicProviderIds(
    system?: PersistedSystemConfigInput
  ): ReadonlySet<string> {
    const ids = new Set<string>()
    system?.providerRuntimeConfigs?.forEach((item) => {
      const id = item.provider.trim()
      if (!isBlank(id) && isPresent(item.providerScript)) ids.add(id)
    })
    return ids
  }

  /** 判断归一化是否改变了原始持久化数据，若改变则可以写回磁盘。 */
  public hasNormalizationChanges(
    parsed: PersistedConfigStoreInput,
    normalized: ConfigStoreShape
  ): boolean {
    return this.serializeValue(parsed) !== this.serializeValue(normalized)
  }

  /** 深拷贝配置对象，避免调用方修改内部引用。 */
  public cloneValue<T>(value: T): T {
    return structuredClone(value)
  }

  /** 把内部配置转换成可持久化配置，并再次经过 zod 校验。 */
  public toPersistedStore(store: ConfigStoreShape): PersistedConfigStoreInput {
    return PersistedConfigStoreSchema.parse(this.cloneValue(store))
  }

  /** 构造默认聊天配置，并解析 provider 默认模型/baseURL/API Key。 */
  private get defaultChatConfig(): ChatConfig {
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

  /** 构造默认系统配置。 */
  private get defaultSystemConfig(): SystemConfig {
    return {
      ...DefaultSystemConfig,
      providerRuntimeConfigs: this.defaultProviderRuntimeConfigs,
    }
  }

  /** 归一化聊天配置。 */
  private normalizeChatConfig(input: PersistedChatConfigInput): ChatConfig {
    const rawProvider = input?.provider?.trim() ?? ''
    // provider-script 动态 provider（AirJelly 等插件注入）注册晚于本次读取：静态清单此刻
    // 查不到它。任何非空但静态清单不认识的 provider 一律视作「等待插件注册的动态 provider」
    // 原样保留其持久化字段——绝不因「此刻查不到」把用户选择重置回默认并写回磁盘（那等于每次
    // 重启永久删掉用户的模型选择，正是 airjelly 被打回 velar 的根因）。插件注入器只在内存注册、
    // 不持久化 providerScript 行，所以不能依赖 persistedDynamicProviderIds 作为唯一证据。
    // 真正失效（provider 拼写错误/插件永久卸载）由发送前 preflight 校验提示，此处不做裁决。
    if (!isBlank(rawProvider) && !this.normalizeProviderId(rawProvider))
      return {
        provider: rawProvider as ChatProviderId,
        apiKey: input?.apiKey ?? DefaultChatConfig.apiKey,
        baseURL: input?.baseURL ?? '',
        model: input?.model ?? '',
        systemPromptAppend: input?.systemPromptAppend ?? DefaultChatConfig.systemPromptAppend,
      }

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
      model: this.providerCollection.resolveModel(
        provider,
        shouldUsePersistedFields
          ? input?.model || providerDefaults.defaultModel
          : providerDefaults.defaultModel
      ),
      systemPromptAppend: input?.systemPromptAppend ?? DefaultChatConfig.systemPromptAppend,
    }
  }

  /** 归一化系统配置。 */
  private normalizeSystemConfig(
    input: PersistedSystemConfigInput,
    chatConfig: ChatConfig,
    persistedDynamicProviderIds: ReadonlySet<string>
  ): SystemConfig {
    return {
      thinkingDepth: isNotUndefined(input?.thinkingDepth)
        ? assertThinkingDepth(input.thinkingDepth, 'system.thinkingDepth')
        : DefaultSystemConfig.thinkingDepth,
      reasoningLanguage: DefaultSystemConfig.reasoningLanguage,
      autoTranslateThinking: isBoolean(input?.autoTranslateThinking)
        ? input.autoTranslateThinking
        : DefaultSystemConfig.autoTranslateThinking,
      defaultEditor:
        isSystemDefaultEditorId(input?.defaultEditor) &&
        input.defaultEditor !== SystemDefaultEditorSystemId
          ? input.defaultEditor
          : DefaultSystemConfig.defaultEditor,
      // WS2 阶段 C：宽容回落 verify（缺省/非法都进默认，生产先积累对比遥测）。
      sessionLedgerRead: isSessionLedgerReadMode(input?.sessionLedgerRead)
        ? input.sessionLedgerRead
        : DefaultSystemConfig.sessionLedgerRead,
      teamModelMatrix: this.normalizeTeamModelMatrix(input?.teamModelMatrix),
      disabledToolNames: this.normalizeStringList(input?.disabledToolNames),
      toolPermissionReviewRequired: isBoolean(input?.toolPermissionReviewRequired)
        ? input.toolPermissionReviewRequired
        : DefaultSystemConfig.toolPermissionReviewRequired,
      prompt: this.normalizePromptConfig(input?.prompt),
      providerRuntimeConfigs: this.normalizeProviderRuntimeConfigs(
        input?.providerRuntimeConfigs ?? [],
        chatConfig,
        persistedDynamicProviderIds
      ),
      openRouter: this.normalizeOpenRouterConfig(input?.openRouter),
      knowledgeEmbedding: this.normalizeKnowledgeEmbeddingConfig(input?.knowledgeEmbedding),
      contextSummarizer: this.normalizeContextSummarizerConfig(input?.contextSummarizer),
      auxiliaryModels: this.normalizeAuxiliaryModelConfigs(input?.auxiliaryModels),
      appResourcePlugins: this.normalizeAppResourcePluginConfig(input?.appResourcePlugins),
      realtimeAudio: this.normalizeRealtimeAudioConfig(input?.realtimeAudio),
      memory: this.normalizeMemoryConfig(input?.memory, input?.advancedRuntime?.autoMemoryEnabled),
      proactiveCompanion: this.normalizeProactiveCompanionConfig(input?.proactiveCompanion),
      advancedRuntime: this.normalizeAdvancedRuntimeConfig(input?.advancedRuntime),
      contextGovernance: this.normalizeContextGovernanceConfig(input?.contextGovernance),
      mcpServers: this.normalizeMcpServerConfigs(input?.mcpServers),
    }
  }

  private normalizeProjectConfig(input: PersistedProjectConfigInput): DesktopProjectConfig {
    return {
      discovery: this.normalizeProjectDiscoveryConfig(input?.discovery),
      git: this.normalizeGitConfig(input?.git),
    }
  }

  /**
   * 归一化外部 MCP 服务器声明。
   *
   * 逐条防御：名称或命令任一为空即丢弃（无法连接）；名称需唯一（工具名前缀与 provider id
   * 唯一）；持久化 schema 已补齐各字段默认值，此处只做过滤与去重。
   */
  private normalizeMcpServerConfigs(
    input?: PersistedMcpServersConfigInput
  ): SystemConfig['mcpServers'] {
    if (!isArray(input)) return []

    const seen = new Set<string>()
    const result: SystemConfig['mcpServers'] = []
    for (const entry of input) {
      const name = entry?.name?.trim() ?? ''
      const command = entry?.command?.trim() ?? ''
      if (isBlank(name) || isBlank(command) || seen.has(name)) continue
      seen.add(name)
      result.push({
        name,
        command,
        args: (entry?.args ?? []).filter(isString),
        env: this.normalizeStringRecord(entry?.env),
        cwd: entry?.cwd?.trim() || null,
        enabled: isBoolean(entry?.enabled) ? entry.enabled : true,
        autoApprove: this.normalizeMcpAutoApprove(entry?.autoApprove),
      })
    }
    return result
  }

  private normalizeMcpAutoApprove(input: unknown): boolean | string[] {
    if (isBoolean(input)) return input
    if (isArray(input))
      return [
        ...new Set(
          input
            .filter(isString)
            .map((name) => name.trim())
            .filter((name) => !isBlank(name))
        ),
      ]
    return false
  }

  private normalizeStringRecord(input: unknown): Record<string, string> {
    if (!isPlainObject(input)) return {}
    const result: Record<string, string> = {}
    for (const [key, value] of Object.entries(input)) {
      if (isString(value)) result[key] = value
    }
    return result
  }

  private normalizeProactiveCompanionConfig(
    input?: PersistedProactiveCompanionConfigInput
  ): SystemConfig['proactiveCompanion'] {
    const defaults = DefaultSystemConfig.proactiveCompanion
    const boundedInteger = (
      value: unknown,
      fallback: number,
      minimum: number,
      maximum: number
    ): number =>
      isFiniteNumber(value) ? Math.min(maximum, Math.max(minimum, Math.round(value))) : fallback
    return {
      enabled: isBoolean(input?.enabled) ? input.enabled : defaults.enabled,
      voiceEnabled: isBoolean(input?.voiceEnabled) ? input.voiceEnabled : defaults.voiceEnabled,
      observeMemory: isBoolean(input?.observeMemory) ? input.observeMemory : defaults.observeMemory,
      quietHoursEnabled: isBoolean(input?.quietHoursEnabled)
        ? input.quietHoursEnabled
        : defaults.quietHoursEnabled,
      quietHoursStart: boundedInteger(input?.quietHoursStart, defaults.quietHoursStart, 0, 23),
      quietHoursEnd: boundedInteger(input?.quietHoursEnd, defaults.quietHoursEnd, 0, 23),
      dailyInterruptionLimit: boundedInteger(
        input?.dailyInterruptionLimit,
        defaults.dailyInterruptionLimit,
        0,
        24
      ),
      globalCooldownMinutes: boundedInteger(
        input?.globalCooldownMinutes,
        defaults.globalCooldownMinutes,
        1,
        1440
      ),
      topicCooldownMinutes: boundedInteger(
        input?.topicCooldownMinutes,
        defaults.topicCooldownMinutes,
        1,
        10080
      ),
      upcomingTaskLeadMinutes: boundedInteger(
        input?.upcomingTaskLeadMinutes,
        defaults.upcomingTaskLeadMinutes,
        1,
        1440
      ),
    }
  }

  /** 直连厂商各自保存配置；Velar 线路只保存选择状态，具体模型由云端内部决策。 */
  private normalizeRealtimeAudioConfig(
    input?: PersistedRealtimeAudioConfigInput
  ): SystemConfig['realtimeAudio'] {
    const defaults = DefaultSystemConfig.realtimeAudio
    const normalizeProvider = (
      provider: 'openai' | 'google'
    ): SystemConfig['realtimeAudio']['providers'][typeof provider] => {
      const providerInput = input?.providers?.[provider]
      const providerDefaults = defaults.providers[provider]
      const persistedVoice = providerInput?.voice?.trim()
      const legacyDefaultVoice = provider === 'openai' ? 'coral' : 'Kore'
      return {
        baseURL: providerInput?.baseURL?.trim().replace(/\/+$/u, '') || providerDefaults.baseURL,
        model: providerInput?.model?.trim() || providerDefaults.model,
        // 旧安装保存的是此前的机械感默认音色；只迁移旧默认，其他自定义声音保持不变。
        voice:
          persistedVoice && persistedVoice !== legacyDefaultVoice
            ? persistedVoice
            : providerDefaults.voice,
        reasoningEffort: providerInput?.reasoningEffort ?? providerDefaults.reasoningEffort,
      }
    }
    return {
      enabled: isBoolean(input?.enabled) ? input.enabled : defaults.enabled,
      provider: input?.provider ?? defaults.provider,
      providers: {
        openai: normalizeProvider('openai'),
        google: normalizeProvider('google'),
      },
    }
  }

  /** 归一化子 Agent 策略/角色模型矩阵。 */
  private normalizeTeamModelMatrix(input?: PersistedTeamModelMatrixInput): TeamModelMatrix {
    const defaults = createDefaultTeamModelMatrix()
    const matrix = {} as TeamModelMatrix

    ThinkingDepthOrder.forEach((strategy) => {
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

  /** 归一化某个团队 worker 的模型配置。 */
  private normalizeTeamWorkerModelConfig(
    fallback: TeamWorkerModelConfig,
    input: LooseOptional<{
      provider?: string
      model?: string
      allowedModels?: string[]
    }>
  ): TeamWorkerModelConfig {
    const provider = this.normalizeTeamModelProviderTarget(input?.provider) ?? fallback.provider

    return {
      provider,
      model: provider === 'auto' ? '' : (input?.model?.trim() ?? fallback.model),
      allowedModels: !isPresent(input?.allowedModels)
        ? [...fallback.allowedModels]
        : this.normalizeStringList(input.allowedModels),
    }
  }

  /** provider 可以是 auto/chat-config，也可以是具体 provider id。 */
  private normalizeTeamModelProviderTarget(value?: string): Nullable<TeamModelProviderTarget> {
    if (value === 'auto' || value === 'chat-config') return value

    return this.normalizeProviderId(value)
  }

  /** 默认 provider runtime 配置，同时应用 API Key 环境变量兜底。 */
  private get defaultProviderRuntimeConfigs(): AgentProviderRuntimeConfig[] {
    return this.providerCollection
      .normalizeRuntimeConfigs([])
      .map((config) => this.applyApiKeyFallback(this.applyProviderEnvFallback(config)))
  }

  /**
   * 归一化所有模型供应商运行配置。
   *
   * 以默认供应商列表为基准，磁盘配置只覆盖已知供应商；
   * 当前聊天供应商会继承聊天配置中的密钥、基础地址和默认模型，并迁移为启用状态。
   */
  private normalizeProviderRuntimeConfigs(
    providerRuntimeConfigs: PersistedProviderRuntimeConfigInput[],
    chatConfig: Pick<ChatConfig, 'provider' | 'apiKey' | 'baseURL' | 'model'>,
    persistedDynamicProviderIds: ReadonlySet<string>
  ): AgentProviderRuntimeConfig[] {
    const fallbackConfigs = this.defaultProviderRuntimeConfigs
    const matchedByProvider = this.createProviderRuntimeConfigMap(providerRuntimeConfigs)
    const normalized = fallbackConfigs.map((fallback) =>
      this.normalizeProviderRuntimeConfig(
        fallback,
        matchedByProvider.get(fallback.provider),
        chatConfig
      )
    )

    // provider-script 动态 provider 尚未注册时不在 fallback 清单里：磁盘行（含 providerScript
    // 清单）原样保留，避免首读归一化把插件 provider 的运行配置从磁盘上抹掉。
    const knownProviders = new Set<string>(normalized.map((config) => config.provider))
    const preservedDynamicRows = providerRuntimeConfigs
      .filter((item) => {
        const id = item.provider.trim()
        return !knownProviders.has(id) && persistedDynamicProviderIds.has(id)
      })
      .map((item) => this.preservePersistedDynamicProviderRuntimeConfig(item, chatConfig))

    return [...normalized, ...preservedDynamicRows]
  }

  /** 未注册动态 provider 的持久化运行配置：字段原样透传，仅补类型层缺省。 */
  private preservePersistedDynamicProviderRuntimeConfig(
    input: PersistedProviderRuntimeConfigInput,
    chatConfig: Pick<ChatConfig, 'provider'>
  ): AgentProviderRuntimeConfig {
    const provider = input.provider.trim() as ChatProviderId
    return {
      provider,
      enabled: provider === chatConfig.provider ? true : input.enabled,
      apiKey: input.apiKey,
      baseURL: input.baseURL,
      defaultModel: input.defaultModel,
      providerScript: (input.providerScript ??
        null) as AgentProviderRuntimeConfig['providerScript'],
      adapter: this.normalizeProviderAdapterConfig(input.adapter),
    }
  }

  /** 把持久化 provider runtime 配置按 provider id 建索引。 */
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

  /** 归一化单个 provider runtime 配置。 */
  private normalizeProviderRuntimeConfig(
    fallback: AgentProviderRuntimeConfig,
    input: LooseOptional<PersistedProviderRuntimeConfigInput>,
    chatConfig: Pick<ChatConfig, 'provider' | 'apiKey' | 'baseURL' | 'model'>
  ): AgentProviderRuntimeConfig {
    const baseConfig = this.applyApiKeyFallback({
      ...this.applyProviderEnvFallback(fallback),
      enabled: isBoolean(input?.enabled) ? input.enabled : fallback.enabled,
      apiKey: input?.apiKey ?? fallback.apiKey,
      baseURL: this.normalizeRuntimeBaseURL(
        fallback.provider,
        input?.baseURL || this.applyProviderEnvFallback(fallback).baseURL
      ),
      defaultModel: this.providerCollection.resolveModel(
        fallback.provider,
        input?.defaultModel || this.applyProviderEnvFallback(fallback).defaultModel
      ),
      providerScript: fallback.providerScript,
      adapter: this.normalizeProviderAdapterConfig(input?.adapter),
    })
    const envAwareBaseConfig = this.applyProviderEnvFallback(baseConfig)

    if (envAwareBaseConfig.provider !== chatConfig.provider) return envAwareBaseConfig

    return this.applyApiKeyFallback({
      ...envAwareBaseConfig,
      enabled: true,
      apiKey: envAwareBaseConfig.apiKey || chatConfig.apiKey,
      baseURL: chatConfig.baseURL || envAwareBaseConfig.baseURL,
      defaultModel: this.providerCollection.resolveModel(
        envAwareBaseConfig.provider,
        chatConfig.model || envAwareBaseConfig.defaultModel
      ),
      adapter: toNullable(envAwareBaseConfig.adapter),
    })
  }

  /** 归一化用户上传的 JS adapter 配置。 */
  private normalizeProviderAdapterConfig(
    input: LooseOptional<{
      kind?: string
      providerId?: string
      filename?: string
      source?: string
    }>
  ): Nullable<AgentProviderAdapterConfig> {
    if (!input || input.kind !== 'js') return null

    const source = input.source?.trim() ?? ''
    if (isBlank(source)) return null

    return {
      kind: 'js',
      providerId: input.providerId?.trim() ?? '',
      filename: input.filename?.trim() ?? '',
      source,
    }
  }

  /** 只接受已知 provider id。 */
  private normalizeProviderId(providerId?: LooseOptional<string>): Nullable<ChatProviderId> {
    if (!isString(providerId) || isBlank(providerId)) return null

    return this.providerCollection.listPresets().some((preset) => preset.id === providerId)
      ? (providerId as ChatProviderId)
      : null
  }

  /** 根据 provider 规则修正 baseURL。 */
  private normalizeRuntimeBaseURL(provider: ChatProviderId, baseURL: string): string {
    return this.providerCollection.resolveBaseURL({
      provider,
      baseURL,
    })
  }

  /** 归一化项目发现配置。 */
  private normalizeProjectDiscoveryConfig(
    input: PersistedProjectDiscoveryConfigInput
  ): DesktopProjectConfig['discovery'] {
    return {
      scanRoots: this.normalizeStringList(input?.scanRoots),
      maxDepth: this.normalizeProjectDiscoveryMaxDepth(input?.maxDepth),
      excludeNames: this.normalizeStringList(input?.excludeNames),
    }
  }

  /** 归一化 Git 全局配置。 */
  private normalizeGitConfig(input: PersistedGitConfigInput): DesktopProjectConfig['git'] {
    const privateKeyPath =
      input?.privateKeyPath?.trim() ||
      input?.sshKeyPath?.trim() ||
      DefaultProjectConfig.git.privateKeyPath

    return {
      githubToken: input?.githubToken?.trim() || DefaultProjectConfig.git.githubToken,
      privateKeyPath,
      sshKeyPath: input?.sshKeyPath?.trim() || privateKeyPath,
    }
  }

  /** 归一化提示词段覆盖配置。 */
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

  /** 归一化 OpenRouter 路由配置。 */
  private normalizeOpenRouterConfig(
    input: PersistedOpenRouterRoutingConfigInput
  ): SystemConfig['openRouter'] {
    return {
      useFreeModelsForDebug:
        input?.useFreeModelsForDebug ?? DefaultSystemConfig.openRouter.useFreeModelsForDebug,
    }
  }

  /** 归一化知识库向量模型配置。 */
  private normalizeKnowledgeEmbeddingConfig(
    input: PersistedKnowledgeEmbeddingConfigInput
  ): SystemConfig['knowledgeEmbedding'] {
    const raw = input?.provider?.trim()
    const model = input?.model?.trim() || DefaultSystemConfig.knowledgeEmbedding.model
    const fallback = DefaultSystemConfig.knowledgeEmbedding.provider
    if (!raw) return { provider: fallback, model }

    if (raw === 'auto') return { provider: 'auto', model }
    if (raw === 'chat-config') return { provider: 'auto', model }

    const provider = this.normalizeProviderId(raw)
    if (provider) return { provider, model }

    return { provider: fallback, model }
  }

  /** 归一化上下文语义压缩摘要模型配置。 */
  private normalizeContextSummarizerConfig(
    input: PersistedContextSummarizerConfigInput
  ): SystemConfig['contextSummarizer'] {
    const raw = input?.provider?.trim()
    const model = input?.model?.trim() || DefaultSystemConfig.contextSummarizer.model
    const fallback = DefaultSystemConfig.contextSummarizer.provider
    if (!raw || raw === 'chat-config') return { provider: 'chat-config', model }

    const provider = this.normalizeProviderId(raw)
    if (provider) return { provider, model }

    return { provider: fallback, model }
  }

  /** 归一化后台辅助任务模型配置。 */
  private normalizeAuxiliaryModelConfigs(
    input: PersistedAuxiliaryModelConfigsInput
  ): SystemConfig['auxiliaryModels'] {
    const defaults = DefaultSystemConfig.auxiliaryModels
    const entries = Object.entries(defaults).map(([taskId, defaultConfig]) => {
      const rawInput = input?.[taskId]
      const rawProvider = rawInput?.provider?.trim()
      const model = rawInput?.model?.trim() ?? defaultConfig.model
      const enabled = isBoolean(rawInput?.enabled) ? rawInput.enabled : defaultConfig.enabled
      const enabledPatch = isBoolean(enabled) ? { enabled } : {}
      if (!rawProvider || rawProvider === 'chat-config')
        return [taskId, { provider: 'chat-config', model, ...enabledPatch }] as const

      const provider = this.normalizeProviderId(rawProvider)
      if (provider) return [taskId, { provider, model, ...enabledPatch }] as const

      return [taskId, { provider: defaultConfig.provider, model, ...enabledPatch }] as const
    })

    return Object.fromEntries(entries) as SystemConfig['auxiliaryModels']
  }

  /** 归一化浏览器配置。 */
  private normalizeBrowserConfig(input: PersistedBrowserConfigInput): DesktopBrowserConfig {
    const searchEngine = input?.searchEngine
    const automationMode = input?.automationMode

    return {
      searchEngine:
        searchEngine === 'google' || searchEngine === 'bing'
          ? searchEngine
          : DefaultBrowserConfig.searchEngine,
      automationMode:
        automationMode === 'webview' || automationMode === 'external'
          ? automationMode
          : DefaultBrowserConfig.automationMode,
    }
  }

  /** 归一化资源插件配置：只保留合法插件 id 的停用记录。 */
  private normalizeAppResourcePluginConfig(
    input: PersistedAppResourcePluginConfigInput
  ): SystemConfig['appResourcePlugins'] {
    return {
      disabled: [...new Set((input?.disabled ?? []).filter(isAppResourcePluginId))],
    }
  }

  /** 记忆配置是唯一运行权威；旧 advancedRuntime 开关只在首次归一化时迁入。 */
  private normalizeMemoryConfig(
    input: PersistedMemoryConfigInput,
    legacyEnabled: unknown
  ): SystemConfig['memory'] {
    const defaults = DefaultSystemConfig.memory
    const enabled = isBoolean(input?.enabled)
      ? input.enabled
      : isBoolean(legacyEnabled)
        ? legacyEnabled
        : defaults.enabled
    return {
      enabled,
      backgroundGrowthEnabled: isBoolean(input?.backgroundGrowthEnabled)
        ? input.backgroundGrowthEnabled
        : defaults.backgroundGrowthEnabled,
      allowBatteryGrowth: isBoolean(input?.allowBatteryGrowth)
        ? input.allowBatteryGrowth
        : defaults.allowBatteryGrowth,
      automaticDeepRecallEnabled: isBoolean(input?.automaticDeepRecallEnabled)
        ? input.automaticDeepRecallEnabled
        : defaults.automaticDeepRecallEnabled,
      capture: {
        chat: isBoolean(input?.capture?.chat) ? input.capture.chat : defaults.capture.chat,
        workspace: isBoolean(input?.capture?.workspace)
          ? input.capture.workspace
          : defaults.capture.workspace,
        computerUse: isBoolean(input?.capture?.computerUse)
          ? input.capture.computerUse
          : defaults.capture.computerUse,
        execution: isBoolean(input?.capture?.execution)
          ? input.capture.execution
          : defaults.capture.execution,
      },
      storeBackends: this.normalizeBackendIdList(input?.storeBackends, defaults.storeBackends),
      derivedIndexBackends: this.normalizeBackendIdList(
        input?.derivedIndexBackends,
        defaults.derivedIndexBackends
      ),
    }
  }

  /**
   * 后端 id 列表归一：去空白 / 去重 / 保序。
   *
   * **未提供**才回落默认；显式给了空数组就是空数组（「我不要派生索引」是一个合法答案，
   * 不该被默认值覆写回去）。认不出的 id 原样留着——解析期落空即「那个后端没装」。
   */
  private normalizeBackendIdList(input: unknown, fallback: readonly string[]): string[] {
    if (!isArray(input)) return [...fallback]
    const ids: string[] = []
    for (const entry of input) {
      if (!isString(entry)) continue
      const id = entry.trim()
      if (id.length > 0 && !ids.includes(id)) ids.push(id)
    }
    return ids
  }

  /**
   * 归一化上下文治理配置——**薄透传，刻意什么都不做**。
   *
   * 别在这里补默认值或做区间校验：治理器的 `resolveContextGovernanceConfig` 已经是宽容解析
   * （缺省回落 + 越界钳制 + 未知档位回落），在壳里再来一遍就是两处阈值，而两处阈值必然漂移。
   * 缺席即 `{}`（= 全默认），用户写了什么就原样递给治理器由它裁决。
   */
  private normalizeContextGovernanceConfig(
    input: NonNullable<PersistedSystemConfigInput>['contextGovernance']
  ): SystemConfig['contextGovernance'] {
    return input ?? {}
  }

  /** 归一化高级运行时控制。 */
  private normalizeAdvancedRuntimeConfig(
    input: PersistedAdvancedRuntimeConfigInput
  ): SystemConfig['advancedRuntime'] {
    const systemNotificationsPermissionStatus = this.resolveSystemNotificationPermissionStatus(
      input?.systemNotificationsPermissionStatus
    )
    const requestedSystemNotificationsEnabled = isBoolean(input?.systemNotificationsEnabled)
      ? input.systemNotificationsEnabled
      : DefaultSystemConfig.advancedRuntime.systemNotificationsEnabled

    return {
      runProfileOverride: resolveRunProfileSelectionId(
        input?.runProfileOverride,
        DefaultSystemConfig.advancedRuntime.runProfileOverride,
        'system.advancedRuntime.runProfileOverride'
      ),
      maxConcurrentSubAgents: this.resolveMaxConcurrentSubAgents(input?.maxConcurrentSubAgents),
      agentEnginesEnabled: isBoolean(input?.agentEnginesEnabled)
        ? input.agentEnginesEnabled
        : DefaultSystemConfig.advancedRuntime.agentEnginesEnabled,
      workspaceSandboxEnabled: isBoolean(input?.workspaceSandboxEnabled)
        ? input.workspaceSandboxEnabled
        : DefaultSystemConfig.advancedRuntime.workspaceSandboxEnabled,
      systemNotificationsEnabled:
        requestedSystemNotificationsEnabled && systemNotificationsPermissionStatus === 'granted',
      systemNotificationsPermissionStatus,
      permissionConfirmationMode: this.resolvePermissionConfirmationMode(input),
    }
  }

  /** 子智能体并发上限：整数并夹在 [1,16]，非法值回退默认。 */
  private resolveMaxConcurrentSubAgents(value: unknown): number {
    if (!isFiniteNumber(value)) return DefaultSystemConfig.advancedRuntime.maxConcurrentSubAgents
    return Math.min(Math.max(Math.floor(value), 1), 16)
  }

  private resolvePermissionConfirmationMode(
    input: PersistedAdvancedRuntimeConfigInput
  ): SystemConfig['advancedRuntime']['permissionConfirmationMode'] {
    switch (input?.permissionConfirmationMode) {
      case 'standard-open':
      case 'never-ask':
      case 'ask-every-time':
        return input.permissionConfirmationMode
      default:
        break
    }

    switch (true) {
      case isTrue(input?.cautiousPermissionMode):
        return 'ask-every-time'
      case isFalse(input?.cautiousPermissionMode):
        return 'standard-open'
      default:
        break
    }

    return DefaultSystemConfig.advancedRuntime.permissionConfirmationMode
  }

  private resolveSystemNotificationPermissionStatus(
    value: unknown
  ): SystemConfig['advancedRuntime']['systemNotificationsPermissionStatus'] {
    switch (value) {
      case 'granted':
      case 'denied':
      case 'unknown':
        return value
      default:
        return DefaultSystemConfig.advancedRuntime.systemNotificationsPermissionStatus
    }
  }

  /** 过滤空字符串并去重。 */
  private normalizeStringList(values?: LooseOptional<string[]>): string[] {
    return [...new Set((values ?? []).filter((value) => !isBlank(value)))]
  }

  /** 限制项目发现深度。 */
  private normalizeProjectDiscoveryMaxDepth(maxDepth?: number): number {
    if (!isFiniteNumber(maxDepth)) return DefaultProjectConfig.discovery.maxDepth

    return Math.max(0, Math.min(Math.round(maxDepth), 12))
  }

  /** 用 JSON 序列化比较配置是否变化。 */
  private serializeValue(value: unknown): string {
    return JSON.stringify(value)
  }

  /** 获取 provider 默认运行配置。 */
  private getProviderRuntimeDefaults(provider: ChatProviderId): AgentProviderRuntimeConfig {
    return this.applyProviderEnvFallback(this.providerCollection.getDefaultRuntimeConfig(provider))
  }

  /** 应用本地模型环境变量，避免用户必须进设置页手填 Ollama 细节。 */
  private applyProviderEnvFallback<T extends AgentProviderRuntimeConfig>(config: T): T {
    if (config.provider !== OllamaProviderId) return config

    return {
      ...config,
      baseURL: resolveOllamaBaseURL(config.baseURL),
      defaultModel: this.providerCollection.resolveModel(
        config.provider,
        resolveOllamaChatModel(config.defaultModel)
      ),
    }
  }

  /** 给 provider config 应用 API Key 兜底。 */
  private applyApiKeyFallback<T extends { provider: ChatProviderId; apiKey: string }>(
    config: T
  ): T {
    return {
      ...config,
      apiKey: this.resolveApiKey(config.provider, config.apiKey),
    }
  }

  /** API Key 优先使用配置，其次使用 provider 对应环境变量，最后使用 preset 默认值。 */
  private resolveApiKey(provider: ChatProviderId, apiKey: string): string {
    if (!isBlank(apiKey)) return apiKey

    const preset = this.providerCollection.requireOperationalManifest(provider)
    const envName = this.providerCollection.getApiKeyEnvironmentName(provider)
    return envName ? process.env[envName] || preset.defaultApiKey || '' : preset.defaultApiKey || ''
  }
}

export { ConfigNormalizer }
export { ConfigNormalizer as ConfigStoreNormalizer }
