import type { SystemConfig } from '@velaros/ipc'
import type { ChatConfig } from '@velaros/ipc'

import { isBlank, isString, toNullable } from '@velaros-ai/velaros/core'
import {
  type AgentProviderRuntimeConfig,
  type ChatProviderId,
  type ModelProviderCollectionApi,
} from '@velaros-ai/velaros/model'
import { modelProfiles } from '@velaros-ai/velaros/model'

import {
  DefaultBrowserConfig,
  DefaultChatConfig,
  DefaultSystemConfig,
} from '@shared/constants/config'
import {
  desktopProviderProtocol,
  isDesktopGateway,
  isDesktopModelProviderIdSupported,
  isDesktopModelProviderPresetSupported,
} from '@shared/DesktopModelCatalog'

import {
  collectPersistedDynamicProviderIds,
  normalizeAdvancedRuntimeConfig,
  normalizeBrowserConfig,
  normalizeMemoryConfig,
  normalizeOpenRouterConfig,
  preservePersistedDynamicProviderRuntimeConfig,
} from '../../domain/rules/ConfigNormalizeConfig'
import type {
  ConfigStoreShape,
  PersistedAuxiliaryModelConfigInput,
  PersistedChatConfigInput,
  PersistedConfigStoreInput,
  PersistedProviderRuntimeConfigInput,
  PersistedSystemConfigInput,
} from '../../domain/types/ConfigTypes'

/** 依据当前模型目录及产品配置生成运行态快照。 */
export interface ConfigNormalizerApi {
  readonly defaultStore: ConfigStoreShape
  normalizeStore(input: PersistedConfigStoreInput): ConfigStoreShape
}

class ConfigNormalizer implements ConfigNormalizerApi {
  constructor(
    private readonly providerCollection: ModelProviderCollectionApi,
    private readonly environment: Readonly<Record<string, string | undefined>>
  ) {}

  /** 返回默认配置。 */
  get defaultStore(): ConfigStoreShape {
    return {
      chat: this.defaultChatConfig,
      system: this.defaultSystemConfig,
      browser: DefaultBrowserConfig,
    }
  }

  /** 归一化完整配置。 */
  public normalizeStore(input: PersistedConfigStoreInput): ConfigStoreShape {
    const persistedDynamicProviderIds = collectPersistedDynamicProviderIds(input.system)
    const chat = this.normalizeChatConfig(input.chat)
    const system = this.normalizeSystemConfig(input.system, persistedDynamicProviderIds)
    const browser = normalizeBrowserConfig(input.browser)

    return { chat, system, browser }
  }

  /** 聊天只保存供应商与模型选择，凭据归系统供应商配置所有。 */
  private get defaultChatConfig(): ChatConfig {
    const provider = DefaultChatConfig.provider
    return {
      provider,
      model: this.providerCollection.getDefaultRuntimeConfig(provider).defaultModel,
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
    // 已填写的选择不能因供应商退役或尚未注册而改投另一服务；可用性由执行准入裁决。
    const inputProvider = this.normalizeProviderId(rawProvider)
    if (!isBlank(rawProvider) && !inputProvider)
      return {
        provider: rawProvider as ChatProviderId,
        model: input?.model ?? '',
      }

    const provider = inputProvider ?? DefaultChatConfig.provider
    const providerDefaults = this.providerCollection.getDefaultRuntimeConfig(provider)

    return {
      provider,
      model: this.providerCollection.resolveModel(
        provider,
        input?.model || providerDefaults.defaultModel
      ),
    }
  }

  /** 归一化系统配置。 */
  private normalizeSystemConfig(
    input: PersistedSystemConfigInput,
    persistedDynamicProviderIds: ReadonlySet<string>
  ): SystemConfig {
    return {
      providerRuntimeConfigs: this.normalizeProviderRuntimeConfigs(
        input?.providerRuntimeConfigs ?? [],
        persistedDynamicProviderIds
      ),
      openRouter: normalizeOpenRouterConfig(input?.openRouter),
      auxiliaryModel: this.normalizeAuxiliaryModelConfig(input?.auxiliaryModel),
      memory: normalizeMemoryConfig(input?.memory),
      advancedRuntime: normalizeAdvancedRuntimeConfig(input?.advancedRuntime),
    }
  }

  /** 默认 provider runtime 配置，同时应用 API Key 环境变量兜底。 */
  private get defaultProviderRuntimeConfigs(): AgentProviderRuntimeConfig[] {
    return this.providerCollection
      .normalizeRuntimeConfigs([])
      .filter((config) => {
        const preset = this.providerCollection
          .listPresets()
          .find((candidate) => candidate.id === config.provider)
        return !!preset && isDesktopModelProviderPresetSupported(preset)
      })
      .map((config) => this.applyApiKeyFallback(config))
  }

  /**
   * 归一化所有模型供应商运行配置。
   *
   * 以默认供应商列表为基准，磁盘配置只覆盖已知供应商；
   * 凭据和启用状态只读取系统供应商行，不从聊天选择补回。
   */
  private normalizeProviderRuntimeConfigs(
    providerRuntimeConfigs: PersistedProviderRuntimeConfigInput[],
    persistedDynamicProviderIds: ReadonlySet<string>
  ): AgentProviderRuntimeConfig[] {
    const fallbackConfigs = this.defaultProviderRuntimeConfigs
    const matchedByProvider = this.createProviderRuntimeConfigMap(providerRuntimeConfigs)
    const normalized = fallbackConfigs.map((fallback) =>
      this.normalizeProviderRuntimeConfig(fallback, matchedByProvider.get(fallback.provider))
    )

    // 新建连接不继承协议的环境密钥或缺省地址。
    for (const input of providerRuntimeConfigs) {
      const provider = input.provider as ChatProviderId
      if (
        desktopProviderProtocol(provider) === provider ||
        normalized.some((row) => row.provider === provider)
      )
        continue
      const connection: SystemConfig['providerRuntimeConfigs'][number] = {
        provider,
        displayName: input.displayName,
        enabled: input.enabled,
        apiKey: input.apiKey.trim(),
        baseURL: input.baseURL.trim(),
        defaultModel: input.defaultModel.trim(),
      }
      normalized.push(connection)
    }

    // provider-script 动态 provider 尚未注册时不在 fallback 清单里：磁盘行（含 providerScript
    // 清单）原样保留，避免首读归一化把插件 provider 的运行配置从磁盘上抹掉。
    const knownProviders = new Set<string>(normalized.map((config) => config.provider))
    const preservedDynamicRows = providerRuntimeConfigs
      .filter((item) => {
        const id = item.provider.trim()
        return (
          isDesktopModelProviderIdSupported(id) &&
          !knownProviders.has(id) &&
          persistedDynamicProviderIds.has(id)
        )
      })
      .map((item) => preservePersistedDynamicProviderRuntimeConfig(item))

    return [...normalized, ...preservedDynamicRows]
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
    input: LooseOptional<PersistedProviderRuntimeConfigInput>
  ): AgentProviderRuntimeConfig {
    return this.applyApiKeyFallback({
      ...fallback,
      ...(isDesktopGateway(fallback.provider) && input?.displayName
        ? { displayName: input.displayName }
        : {}),
      enabled: input?.enabled ?? fallback.enabled,
      apiKey: input?.apiKey ?? fallback.apiKey,
      // 自定义端点允许暂存未完成的输入，调用时再校验。
      baseURL:
        fallback.provider === 'anthropic-messages'
          ? (input?.baseURL ?? fallback.baseURL).trim()
          : this.providerCollection.resolveBaseURL({
              provider: fallback.provider,
              baseURL: input?.baseURL || fallback.baseURL,
            }),
      defaultModel: this.providerCollection.resolveModel(
        fallback.provider,
        input?.defaultModel || fallback.defaultModel
      ),
      providerScript: fallback.providerScript,
    })
  }

  /** 只接受已知 provider id。 */
  private normalizeProviderId(providerId?: LooseOptional<string>): Nullable<ChatProviderId> {
    if (!isString(providerId) || isBlank(providerId)) return null

    return this.providerCollection
      .listPresets()
      .some((preset) => preset.id === providerId && isDesktopModelProviderPresetSupported(preset))
      ? (providerId as ChatProviderId)
      : null
  }

  /** 归一化后台辅助任务模型配置。 */
  private normalizeAuxiliaryModelConfig(
    input: PersistedAuxiliaryModelConfigInput
  ): SystemConfig['auxiliaryModel'] {
    const defaults = DefaultSystemConfig.auxiliaryModel
    const provider = input?.provider?.trim()
    const model = input?.model.trim()
    return {
      enabled: input?.enabled ?? defaults.enabled,
      provider: provider && model ? (provider as ChatProviderId) : '',
      model: provider && model ? model : '',
      reasoningLevel: input?.reasoningLevel ?? defaults.reasoningLevel,
      nextSuggestions: input?.nextSuggestions ?? defaults.nextSuggestions,
      skillCapture: input?.skillCapture ?? defaults.skillCapture,
    }
  }

  /** 系统供应商凭据统一解析当前环境变量与目录默认值。 */
  private applyApiKeyFallback(config: AgentProviderRuntimeConfig): AgentProviderRuntimeConfig {
    return {
      ...config,
      apiKey: this.resolveApiKey(config.provider, config.apiKey),
    }
  }

  /** API Key 优先使用配置，其次使用 provider 对应环境变量，最后使用 preset 默认值。 */
  private resolveApiKey(provider: ChatProviderId, apiKey: string): string {
    const preset = this.providerCollection.requireOperationalManifest(provider)
    const envName = this.providerCollection.getApiKeyEnvironmentName(provider)
    return (
      modelProfiles.credential({
        configuredCredential: apiKey,
        environmentName: toNullable(envName),
        environment: this.environment,
      }) ||
      preset.defaultApiKey ||
      ''
    )
  }
}

/** 组装层注入模型目录与环境变量；模型解析沿用当前 Model 合同。 */
export function createConfigNormalizer(
  providerCollection: ModelProviderCollectionApi,
  environment: Readonly<Record<string, string | undefined>> = {}
): ConfigNormalizerApi {
  return new ConfigNormalizer(providerCollection, environment)
}
