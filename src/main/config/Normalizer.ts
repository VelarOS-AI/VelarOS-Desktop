import {
  ChatProviderPresets,
  DefaultChatConfig,
  getChatProviderApiKeyEnv,
  getDefaultProviderRuntimeConfig,
  getModelProviderManifest,
  getResolvedProviderModel,
  resolveChatBaseURL,
} from '@velaros/core/constants/chat'
import { type ConfigKey, DefaultSystemConfig } from '@velaros/core/constants/config'
import {
  OllamaProviderId,
  resolveOllamaBaseURL,
  resolveOllamaChatModel,
  resolveOllamaEmbeddingModel,
} from '@velaros/core/constants/localModelEnv'
import {
  AgentSkillRoleIds,
  DefaultAgentSkillPriority,
  DefaultAgentSkillRoleId,
} from '@velaros/core/constants/skills'
import {
  createDefaultTeamModelMatrix,
  TeamWorkerOrder,
  ThinkingDepthOrder,
} from '@velaros/core/constants/team'
import {
  assertAutoVerificationMode,
  assertThinkingDepth,
  resolveRunProfileSelectionId,
} from '@velaros/core/constants/typedFieldAsserts'
import type {
  AgentProviderAdapterConfig,
  AgentProviderRuntimeConfig,
  AgentRoleId,
  AgentSkillConfig,
  ChatConfig,
  ChatProviderId,
  ReasoningLanguagePreference,
  SystemConfig,
  TeamModelMatrix,
  TeamModelProviderTarget,
  TeamWorkerModelConfig,
} from '@velaros/core/types'

import {
  isSystemDefaultEditorId,
  SystemDefaultEditorSystemId,
} from '@shared/constants/defaultEditor'

import { type PersistedConfigStoreInput, PersistedConfigStoreSchema } from './Schema'

const KnownProviderIds = new Set(ChatProviderPresets.map((preset) => preset.id))

type PersistedChatConfigInput = PersistedConfigStoreInput['chat']
type PersistedSystemConfigInput = PersistedConfigStoreInput['system']
type PersistedProjectDiscoveryConfigInput =
  NonNullable<PersistedSystemConfigInput>['projectDiscovery']
type PersistedGitConfigInput = NonNullable<PersistedSystemConfigInput>['git']
type PersistedSkillsConfigInput = NonNullable<PersistedSystemConfigInput>['skills']
type PersistedPromptConfigInput = NonNullable<PersistedSystemConfigInput>['prompt']
type PersistedOpenRouterRoutingConfigInput = NonNullable<PersistedSystemConfigInput>['openRouter']
type PersistedMemoryEmbeddingConfigInput =
  NonNullable<PersistedSystemConfigInput>['memoryEmbedding']
type PersistedContextSummarizerConfigInput =
  NonNullable<PersistedSystemConfigInput>['contextSummarizer']
type PersistedAuxiliaryModelConfigsInput =
  NonNullable<PersistedSystemConfigInput>['auxiliaryModels']
type PersistedBrowserConfigInput = NonNullable<PersistedSystemConfigInput>['browser']
type PersistedSystemSafetyConfigInput = NonNullable<PersistedSystemConfigInput>['systemSafety']
type PersistedAdvancedRuntimeConfigInput =
  NonNullable<PersistedSystemConfigInput>['advancedRuntime']
type PersistedTeamModelMatrixInput = NonNullable<
  NonNullable<PersistedSystemConfigInput>['teamModelMatrix']
>
type PersistedProviderRuntimeConfigInput = NonNullable<
  NonNullable<PersistedSystemConfigInput>['providerRuntimeConfigs']
>[number]

/** 主进程内部使用的完整配置形状。 */
export interface ConfigStoreShape {
  [ConfigKey.CHAT]: ChatConfig
  [ConfigKey.SYSTEM]: SystemConfig
}

/**
 * 配置归一化器。
 *
 * 负责把磁盘上的宽松配置转换成当前版本强类型配置：
 * 补默认值、过滤未知 provider/role、规范模型矩阵、从环境变量补 API Key。
 */
class ConfigNormalizer {
  /** 返回默认配置。 */
  get defaultStore(): ConfigStoreShape {
    return {
      chat: this.defaultChatConfig,
      system: this.defaultSystemConfig,
    }
  }

  /** 归一化完整配置。 */
  public normalizeStore(input: PersistedConfigStoreInput): ConfigStoreShape {
    const chat = this.normalizeChatConfig(input.chat)
    const system = this.normalizeSystemConfig(input.system, chat)

    return {
      chat,
      system,
    }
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

  /** 归一化系统配置。 */
  private normalizeSystemConfig(
    input: PersistedSystemConfigInput,
    chatConfig: ChatConfig
  ): SystemConfig {
    return {
      thinkingDepth: isNotUndefined(input?.thinkingDepth)
        ? assertThinkingDepth(input.thinkingDepth, 'system.thinkingDepth')
        : DefaultSystemConfig.thinkingDepth,
      reasoningLanguage: this.normalizeReasoningLanguage(input?.reasoningLanguage),
      autoTranslateThinking: isBoolean(input?.autoTranslateThinking)
        ? input.autoTranslateThinking
        : DefaultSystemConfig.autoTranslateThinking,
      autoVerificationMode: isNotUndefined(input?.autoVerificationMode)
        ? assertAutoVerificationMode(input.autoVerificationMode, 'system.autoVerificationMode')
        : DefaultSystemConfig.autoVerificationMode,
      defaultEditor:
        isSystemDefaultEditorId(input?.defaultEditor) &&
        input.defaultEditor !== SystemDefaultEditorSystemId
          ? input.defaultEditor
          : DefaultSystemConfig.defaultEditor,
      teamModelMatrix: this.normalizeTeamModelMatrix(input?.teamModelMatrix),
      disabledToolNames: this.normalizeStringList(input?.disabledToolNames),
      projectDiscovery: this.normalizeProjectDiscoveryConfig(input?.projectDiscovery),
      git: this.normalizeGitConfig(input?.git),
      skills: this.normalizeSkillsConfig(input?.skills),
      prompt: this.normalizePromptConfig(input?.prompt),
      providerRuntimeConfigs: this.normalizeProviderRuntimeConfigs(
        input?.providerRuntimeConfigs ?? [],
        chatConfig
      ),
      openRouter: this.normalizeOpenRouterConfig(input?.openRouter),
      memoryEmbedding: this.normalizeMemoryEmbeddingConfig(input?.memoryEmbedding),
      contextSummarizer: this.normalizeContextSummarizerConfig(input?.contextSummarizer),
      auxiliaryModels: this.normalizeAuxiliaryModelConfigs(input?.auxiliaryModels),
      browser: this.normalizeBrowserConfig(input?.browser),
      systemSafety: this.normalizeSystemSafetyConfig(input?.systemSafety),
      advancedRuntime: this.normalizeAdvancedRuntimeConfig(input?.advancedRuntime),
    }
  }

  private normalizeReasoningLanguage(value: unknown): ReasoningLanguagePreference {
    return value === 'zh' || value === 'en' || value === 'auto'
      ? value
      : DefaultSystemConfig.reasoningLanguage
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
  private normalizeTeamModelProviderTarget(
    value: string | undefined
  ): Nullable<TeamModelProviderTarget> {
    if (value === 'auto' || value === 'chat-config') return value

    return this.normalizeProviderId(value)
  }

  /** 默认 provider runtime 配置，同时应用 API Key 环境变量兜底。 */
  private get defaultProviderRuntimeConfigs(): AgentProviderRuntimeConfig[] {
    return DefaultSystemConfig.providerRuntimeConfigs.map((config) =>
      this.applyApiKeyFallback(this.applyProviderEnvFallback(config))
    )
  }

  /**
   * 归一化所有模型供应商运行配置。
   *
   * 以默认供应商列表为基准，磁盘配置只覆盖已知供应商；
   * 当前聊天供应商会继承聊天配置中的密钥、基础地址和默认模型，并迁移为启用状态。
   */
  private normalizeProviderRuntimeConfigs(
    providerRuntimeConfigs: PersistedProviderRuntimeConfigInput[],
    chatConfig: Pick<ChatConfig, 'provider' | 'apiKey' | 'baseURL' | 'model'>
  ): AgentProviderRuntimeConfig[] {
    const fallbackConfigs = this.defaultProviderRuntimeConfigs
    const matchedByProvider = this.createProviderRuntimeConfigMap(providerRuntimeConfigs)

    return fallbackConfigs.map((fallback) =>
      this.normalizeProviderRuntimeConfig(
        fallback,
        matchedByProvider.get(fallback.provider),
        chatConfig
      )
    )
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
    input: PersistedProviderRuntimeConfigInput | undefined,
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
      defaultModel: getResolvedProviderModel(
        fallback.provider,
        input?.defaultModel || this.applyProviderEnvFallback(fallback).defaultModel
      ),
      adapter: this.normalizeProviderAdapterConfig(input?.adapter),
    })
    const envAwareBaseConfig = this.applyProviderEnvFallback(baseConfig)

    if (envAwareBaseConfig.provider !== chatConfig.provider) return envAwareBaseConfig

    return this.applyApiKeyFallback({
      ...envAwareBaseConfig,
      enabled: true,
      apiKey: envAwareBaseConfig.apiKey || chatConfig.apiKey,
      baseURL: chatConfig.baseURL || envAwareBaseConfig.baseURL,
      defaultModel: getResolvedProviderModel(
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
    if (source.isBlank) return null

    return {
      kind: 'js',
      providerId: input.providerId?.trim() ?? '',
      filename: input.filename?.trim() ?? '',
      source,
    }
  }

  /** 只接受已知 provider id。 */
  private normalizeProviderId(providerId?: LooseOptional<string>): Nullable<ChatProviderId> {
    if (!isString(providerId) || providerId.isBlank) return null

    return KnownProviderIds.has(providerId as ChatProviderId)
      ? (providerId as ChatProviderId)
      : null
  }

  /** 根据 provider 规则修正 baseURL。 */
  private normalizeRuntimeBaseURL(provider: ChatProviderId, baseURL: string): string {
    return resolveChatBaseURL({
      provider,
      baseURL,
    })
  }

  /** 归一化项目发现配置。 */
  private normalizeProjectDiscoveryConfig(
    input: PersistedProjectDiscoveryConfigInput
  ): SystemConfig['projectDiscovery'] {
    return {
      scanRoots: this.normalizeStringList(input?.scanRoots),
      maxDepth: this.normalizeProjectDiscoveryMaxDepth(input?.maxDepth),
      excludeNames: this.normalizeStringList(input?.excludeNames),
    }
  }

  /** 归一化 Git 全局配置。 */
  private normalizeGitConfig(input: PersistedGitConfigInput): SystemConfig['git'] {
    const privateKeyPath =
      input?.privateKeyPath?.trim() ||
      input?.sshKeyPath?.trim() ||
      DefaultSystemConfig.git.privateKeyPath

    return {
      githubToken: input?.githubToken?.trim() || DefaultSystemConfig.git.githubToken,
      privateKeyPath,
      sshKeyPath: input?.sshKeyPath?.trim() || privateKeyPath,
    }
  }

  /**
   * 归一化全局技能配置。
   *
   * 空 label/markdown、无有效 role 的条目会被丢弃；同 id 条目保留最后一次出现。
   */
  private normalizeSkillsConfig(input: PersistedSkillsConfigInput): SystemConfig['skills'] {
    const entries = new Map<string, AgentSkillConfig>()

    for (const item of input?.entries ?? []) {
      const markdown = item.markdown.trim()
      const label = item.label.trim()
      if (markdown.isBlank || label.isBlank) {
        continue
      }

      const roleIds = this.normalizeSkillRoleIds(item.roleIds)
      if (roleIds.isEmpty) {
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
        priority: isFiniteNumber(item.priority) ? item.priority : DefaultAgentSkillPriority,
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

  /** 过滤技能 role id，缺失时使用默认 role。 */
  private normalizeSkillRoleIds(values: string[] | undefined): AgentRoleId[] {
    const knownRoleIds = new Set<AgentRoleId>(AgentSkillRoleIds)
    const roleIds = this.normalizeStringList(values).filter((roleId): roleId is AgentRoleId =>
      knownRoleIds.has(roleId as AgentRoleId)
    )

    return !roleIds.isEmpty ? roleIds : [DefaultAgentSkillRoleId]
  }

  /** 归一化技能 id；没有 id 时从 label 生成可读 id。 */
  private normalizeSkillId(id: LooseOptional<string>, label: string): LooseOptional<string> {
    const normalizedId = id?.trim()
    if (normalizedId && !normalizedId.isBlank) return normalizedId

    const readable = label
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48)

    return readable ? `global:${readable}` : null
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

  /** 归一化记忆向量模型配置。 */
  private normalizeMemoryEmbeddingConfig(
    input: PersistedMemoryEmbeddingConfigInput
  ): SystemConfig['memoryEmbedding'] {
    const raw = input?.provider?.trim()
    const envModel = resolveOllamaEmbeddingModel()
    const model =
      input?.model?.trim() ||
      (raw === OllamaProviderId || (!raw && envModel) ? envModel : '') ||
      DefaultSystemConfig.memoryEmbedding.model
    const fallback = DefaultSystemConfig.memoryEmbedding.provider
    if (!raw) return { provider: envModel ? OllamaProviderId : fallback, model }

    if (raw === 'auto' || raw === 'chat-config') return { provider: raw, model }

    if (KnownProviderIds.has(raw as ChatProviderId))
      return { provider: raw as ChatProviderId, model }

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

    if (KnownProviderIds.has(raw as ChatProviderId))
      return { provider: raw as ChatProviderId, model }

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
      if (!rawProvider || rawProvider === 'chat-config')
        return [taskId, { provider: 'chat-config', model }] as const

      if (KnownProviderIds.has(rawProvider as ChatProviderId))
        return [taskId, { provider: rawProvider as ChatProviderId, model }] as const

      return [taskId, { provider: defaultConfig.provider, model }] as const
    })

    return Object.fromEntries(entries) as SystemConfig['auxiliaryModels']
  }

  /** 归一化浏览器配置。 */
  private normalizeBrowserConfig(input: PersistedBrowserConfigInput): SystemConfig['browser'] {
    const searchEngine = input?.searchEngine
    const automationMode = input?.automationMode

    return {
      searchEngine:
        searchEngine === 'google' || searchEngine === 'bing'
          ? searchEngine
          : DefaultSystemConfig.browser.searchEngine,
      automationMode:
        automationMode === 'webview' || automationMode === 'external'
          ? automationMode
          : DefaultSystemConfig.browser.automationMode,
    }
  }

  private normalizeSystemSafetyConfig(
    input: PersistedSystemSafetyConfigInput
  ): SystemConfig['systemSafety'] {
    const defaults = DefaultSystemConfig.systemSafety
    const numberOrDefault = (value: unknown, fallback: number): number =>
      isFiniteNumber(value) && value > 0 ? value : fallback
    const percentOrDefault = (value: unknown, fallback: number): number =>
      isFiniteNumber(value) && value >= 0 && value <= 100 ? value : fallback
    const mode =
      input?.mode === 'observe' || input?.mode === 'protective'
        ? input.mode
        : defaults.mode

    return {
      enabled: isBoolean(input?.enabled) ? input.enabled : defaults.enabled,
      mode,
      sampleIntervalMs: numberOrDefault(input?.sampleIntervalMs, defaults.sampleIntervalMs),
      cpuUsageWarnPercent: percentOrDefault(
        input?.cpuUsageWarnPercent,
        defaults.cpuUsageWarnPercent
      ),
      cpuUsageCriticalPercent: percentOrDefault(
        input?.cpuUsageCriticalPercent,
        defaults.cpuUsageCriticalPercent
      ),
      memoryUsageWarnPercent: percentOrDefault(
        input?.memoryUsageWarnPercent,
        defaults.memoryUsageWarnPercent
      ),
      memoryUsageCriticalPercent: percentOrDefault(
        input?.memoryUsageCriticalPercent,
        defaults.memoryUsageCriticalPercent
      ),
      swapUsageWarnPercent: percentOrDefault(
        input?.swapUsageWarnPercent,
        defaults.swapUsageWarnPercent
      ),
      swapUsageCriticalPercent: percentOrDefault(
        input?.swapUsageCriticalPercent,
        defaults.swapUsageCriticalPercent
      ),
      loadWarnPercent: numberOrDefault(input?.loadWarnPercent, defaults.loadWarnPercent),
      loadCriticalPercent: numberOrDefault(
        input?.loadCriticalPercent,
        defaults.loadCriticalPercent
      ),
      velarosProcessMemoryWarnBytes: numberOrDefault(
        input?.velarosProcessMemoryWarnBytes,
        defaults.velarosProcessMemoryWarnBytes
      ),
      velarosProcessMemoryCriticalBytes: numberOrDefault(
        input?.velarosProcessMemoryCriticalBytes,
        defaults.velarosProcessMemoryCriticalBytes
      ),
      modelDiagnosisEnabled: isBoolean(input?.modelDiagnosisEnabled)
        ? input.modelDiagnosisEnabled
        : defaults.modelDiagnosisEnabled,
    }
  }

  /** 归一化高级运行时控制。 */
  private normalizeAdvancedRuntimeConfig(
    input: PersistedAdvancedRuntimeConfigInput
  ): SystemConfig['advancedRuntime'] {
    const contextAttentionRouterMode = this.resolveContextAttentionRouterMode(input)
    return {
      runProfileOverride: resolveRunProfileSelectionId(
        input?.runProfileOverride,
        DefaultSystemConfig.advancedRuntime.runProfileOverride,
        'system.advancedRuntime.runProfileOverride'
      ),
      autoMemoryEnabled: isBoolean(input?.autoMemoryEnabled)
        ? input.autoMemoryEnabled
        : DefaultSystemConfig.advancedRuntime.autoMemoryEnabled,
      workspaceSandboxEnabled: isBoolean(input?.workspaceSandboxEnabled)
        ? input.workspaceSandboxEnabled
        : DefaultSystemConfig.advancedRuntime.workspaceSandboxEnabled,
      contextAttentionRouterEnabled: contextAttentionRouterMode !== 'off',
      contextAttentionRouterMode,
      permissionConfirmationMode: this.resolvePermissionConfirmationMode(input),
    }
  }

  private resolveContextAttentionRouterMode(
    input: PersistedAdvancedRuntimeConfigInput
  ): SystemConfig['advancedRuntime']['contextAttentionRouterMode'] {
    switch (input?.contextAttentionRouterMode) {
      case 'off':
      case 'shadow':
      case 'guarded':
      case 'active':
        return input.contextAttentionRouterMode
      default:
        break
    }

    if (isTrue(input?.contextAttentionRouterEnabled)) return 'guarded'
    if (isFalse(input?.contextAttentionRouterEnabled)) return 'off'

    return DefaultSystemConfig.advancedRuntime.contextAttentionRouterMode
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

  /** 过滤空字符串并去重。 */
  private normalizeStringList(values?: LooseOptional<string[]>): string[] {
    return [...new Set((values ?? []).filter((value) => !value.isBlank))]
  }

  /** 限制项目发现深度。 */
  private normalizeProjectDiscoveryMaxDepth(maxDepth?: number): number {
    if (!isFiniteNumber(maxDepth)) return DefaultSystemConfig.projectDiscovery.maxDepth

    return Math.max(0, Math.min(Math.round(maxDepth), 12))
  }

  /** 用 JSON 序列化比较配置是否变化。 */
  private serializeValue(value: any): string {
    return JSON.stringify(value)
  }

  /** 获取 provider 默认运行配置。 */
  private getProviderRuntimeDefaults(provider: ChatProviderId): AgentProviderRuntimeConfig {
    return this.applyProviderEnvFallback(getDefaultProviderRuntimeConfig(provider))
  }

  /** 应用本地模型环境变量，避免用户必须进设置页手填 Ollama 细节。 */
  private applyProviderEnvFallback<T extends AgentProviderRuntimeConfig>(config: T): T {
    if (config.provider !== OllamaProviderId) return config

    return {
      ...config,
      baseURL: resolveOllamaBaseURL(config.baseURL),
      defaultModel: getResolvedProviderModel(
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
    if (!apiKey.isBlank) return apiKey

    const preset = getModelProviderManifest(provider)
    const envName = getChatProviderApiKeyEnv(provider)
    return envName ? process.env[envName] || preset.defaultApiKey || '' : preset.defaultApiKey || ''
  }
}

export { ConfigNormalizer }
export { ConfigNormalizer as ConfigStoreNormalizer }
