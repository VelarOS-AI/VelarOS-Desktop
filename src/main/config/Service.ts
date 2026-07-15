import {
  ChatProviderPresets,
  createDefaultProviderRuntimeConfigs,
  DefaultChatConfig,
  getModelProviderManifest,
} from '@velaros/core/constants/chat'
import { type AppConfigMap, ConfigKey, type ConfigKeyValue } from '@velaros/core/constants/config'
import { AppError } from '@velaros/core/error'
import type { ChatConfig, ChatProviderId, SystemConfig } from '@velaros/core/types'

import type { ConfigStore, ConfigStoreShape } from './Store'

interface ConfigBinding {
  get: () => AppConfigMap[ConfigKeyValue]
  set: (value: any) => void
}

interface ConfigServiceOptions {
  isProviderScriptAvailable?: (provider: ChatProviderId) => boolean
}

/**
 * 配置服务。
 *
 * ConfigStore 负责磁盘读写和 schema/default normalize；ConfigService 只保留
 * 主进程内部和 IPC 适配器需要的薄封装。
 */
class ConfigService {
  private readonly log = Log.tag('ConfigService')
  private readonly isProviderScriptAvailable: (provider: ChatProviderId) => boolean
  private readonly configBindings: Record<ConfigKeyValue, ConfigBinding> = {
    [ConfigKey.CHAT]: {
      get: () => this.chatConfig,
      set: (value) => {
        this.chatConfig = value as ChatConfig
      },
    },
    [ConfigKey.SYSTEM]: {
      get: () => this.systemConfig,
      set: (value) => {
        this.systemConfig = value as SystemConfig
      },
    },
  }

  constructor(
    private readonly configStore: Pick<ConfigStore, 'store' | 'writeStore'>,
    options: ConfigServiceOptions = {}
  ) {
    this.isProviderScriptAvailable = options.isProviderScriptAvailable ?? (() => false)
    this.synchronizeProviderScriptAvailability()
  }

  get chatConfig(): ChatConfig {
    return this.configStore.store.chat
  }

  set chatConfig(config: ChatConfig) {
    this.writeStore({
      ...this.configStore.store,
      chat: config,
    })
  }

  get systemConfig(): SystemConfig {
    return this.configStore.store.system
  }

  set systemConfig(config: SystemConfig) {
    this.writeStore({
      ...this.configStore.store,
      system: config,
    })
  }

  /** 读取用户停用的资源插件集合。 */
  public getDisabledAppResourcePlugins(): SystemConfig['appResourcePlugins']['disabled'] {
    return this.systemConfig.appResourcePlugins.disabled
  }

  /** 持久化资源插件启停：enabled=false 加入停用集，enabled=true 移出。 */
  public setAppResourcePluginEnabled(
    id: SystemConfig['appResourcePlugins']['disabled'][number],
    enabled: boolean
  ): SystemConfig['appResourcePlugins']['disabled'] {
    const system = this.systemConfig
    const disabled = new Set(system.appResourcePlugins.disabled)
    if (enabled) {
      disabled.delete(id)
    } else {
      disabled.add(id)
    }

    this.systemConfig = {
      ...system,
      appResourcePlugins: { ...system.appResourcePlugins, disabled: [...disabled] },
    }

    return [...disabled]
  }

  /** 动态 provider 注册/撤销后重新对齐运行配置，并把最新 manifest 下发给 renderer。 */
  public refreshProviderScriptAvailability(): void {
    const current = this.configStore.store
    const synchronized = this.applyProviderScriptAvailability(current)
    if (synchronized !== current) this.configStore.writeStore(synchronized)
  }

  /**
   * 按提示段标识持久化启停覆盖。
   *
   * 智能体构建系统提示时会读取覆盖配置：
   * 被关闭的段会跳过，并把原因展示到提示追踪和调试面板里。
   */
  public upsertPromptSegmentOverride(input: {
    id: string
    enabled: boolean
    reason?: LooseOptional<string>
  }): void {
    const id = input.id.trim()
    if (id.isBlank) {
      throw new AppError('VALIDATION', '提示词段 id 不能为空。')
    }

    const system = this.systemConfig

    this.systemConfig = {
      ...system,
      prompt: {
        ...system.prompt,
        segmentOverrides: [
          ...system.prompt.segmentOverrides.filter((entry) => entry.id !== id),
          {
            id,
            enabled: input.enabled,
            reason: input.reason?.trim() || null,
            updatedAt: Date.now(),
          },
        ],
      },
    }
  }

  public getConfigByKeyPublic(key: string): AppConfigMap[ConfigKeyValue] {
    return this.getConfigBinding(key).get()
  }

  public setConfigByKeyPublic(key: string, value: any): void {
    this.getConfigBinding(key).set(value)

    this.log.info('config saved', { key })
  }

  private getConfigBinding(key: string): ConfigBinding {
    const binding = this.configBindings[key as ConfigKeyValue]
    if (!binding) {
      throw new AppError('VALIDATION', `不支持的配置键：${key}`)
    }

    return binding
  }

  /**
   * provider-script 是注入能力，不是普通的生产内置 provider。
   * 运行配置必须服从脚本注册表，避免旧配置在未注入时继续暴露档位或被执行链路选中。
   */
  private synchronizeProviderScriptAvailability(): void {
    const current = this.configStore.store
    const synchronized = this.applyProviderScriptAvailability(current)
    if (synchronized !== current) this.configStore.writeStore(synchronized)
  }

  private writeStore(store: ConfigStoreShape): void {
    this.configStore.writeStore(this.applyProviderScriptAvailability(store))
  }

  private applyProviderScriptAvailability(store: ConfigStoreShape): ConfigStoreShape {
    const knownProviderIds = new Set(ChatProviderPresets.map(({ id }) => id))
    const currentByProvider = new Map(
      store.system.providerRuntimeConfigs
        .filter(({ provider }) => knownProviderIds.has(provider))
        .map((runtimeConfig) => [runtimeConfig.provider, runtimeConfig] as const)
    )
    let providerRuntimeConfigsChanged =
      currentByProvider.size !== store.system.providerRuntimeConfigs.length
    const providerRuntimeConfigs = createDefaultProviderRuntimeConfigs().map((fallback) => {
      const current = currentByProvider.get(fallback.provider)
      const runtimeConfig = current
        ? { ...fallback, ...current, providerScript: fallback.providerScript }
        : fallback
      if (!current || current.providerScript !== fallback.providerScript) {
        providerRuntimeConfigsChanged = true
      }
      const manifest = getModelProviderManifest(runtimeConfig.provider)
      if (manifest.adapterKind !== 'provider-script') return runtimeConfig

      let available = false
      try {
        available = this.isProviderScriptAvailable(runtimeConfig.provider)
      } catch (error) {
        this.log.warn('provider script availability check failed', {
          provider: runtimeConfig.provider,
          error: AppError.getMessage(error),
        })
      }
      if (runtimeConfig.enabled === available) return runtimeConfig

      providerRuntimeConfigsChanged = true
      return { ...runtimeConfig, enabled: available }
    })

    const selectedManifest = getModelProviderManifest(store.chat.provider)
    const selectedProviderUnavailable =
      !knownProviderIds.has(store.chat.provider) ||
      (selectedManifest.adapterKind === 'provider-script' &&
        !providerRuntimeConfigs.some(
          (runtimeConfig) => runtimeConfig.provider === store.chat.provider && runtimeConfig.enabled
        ))
    if (!providerRuntimeConfigsChanged && !selectedProviderUnavailable) return store

    const chat = selectedProviderUnavailable
      ? {
          ...store.chat,
          provider: DefaultChatConfig.provider,
          apiKey: DefaultChatConfig.apiKey,
          baseURL: DefaultChatConfig.baseURL,
          model: DefaultChatConfig.model,
        }
      : store.chat
    const synchronizedRuntimeConfigs = selectedProviderUnavailable
      ? providerRuntimeConfigs.map((runtimeConfig) =>
          runtimeConfig.provider === DefaultChatConfig.provider && !runtimeConfig.enabled
            ? { ...runtimeConfig, enabled: true }
            : runtimeConfig
        )
      : providerRuntimeConfigs

    return {
      ...store,
      chat,
      system: {
        ...store.system,
        providerRuntimeConfigs: synchronizedRuntimeConfigs,
      },
    }
  }
}
export { ConfigService }
export type { ConfigServiceOptions }
