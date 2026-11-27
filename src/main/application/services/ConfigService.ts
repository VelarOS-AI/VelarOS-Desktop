import type { DesktopBrowserConfig, SystemConfig } from '@velaros/ipc'
import type { ChatConfig } from '@velaros/ipc'
import { type AppConfigMap, ConfigKey, type ConfigKeyValue } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import type { ChatProviderId, ModelProviderCollectionApi } from '@velaros-ai/velaros/model'

import {
  isDesktopModelProviderIdSupported,
  isDesktopModelProviderPresetSupported,
} from '@shared/DesktopModelCatalog'

import {
  hashGatewayConnection,
  isOpenAIGatewayProvider,
  type OpenAIGatewaySwitch,
  planOpenAIGatewaySelection,
} from '../../domain/rules/OpenAIGatewaySelection'
import type { ConfigBinding, ConfigStoreShape } from '../../domain/types/ConfigTypes'
import type { ConfigStoreApi } from '../state/ConfigStore'

interface ConfigServiceOptions {
  isProviderScriptAvailable?: (provider: ChatProviderId) => boolean
}

/**
 * 配置服务。
 *
 * ConfigStore 负责磁盘读写和 schema/default normalize；ConfigService 只保留
 * 主进程内部和 IPC 适配器需要的薄封装。
 */
/** 配置的业务读写与系统设置订阅。 */
export interface ConfigServiceApi {
  readonly modelProviders: ModelProviderCollectionApi
  chatConfig: ChatConfig
  systemConfig: SystemConfig
  browserConfig: DesktopBrowserConfig
  onSystemConfigChanged(
    listener: (previous: SystemConfig, next: SystemConfig) => void | Promise<void>
  ): () => void
  rememberOpenAIGatewaySwitch(attempt: OpenAIGatewaySwitch, expectedChat: ChatConfig): boolean
  refreshProviderScriptAvailability(): void
  getConfigByKeyPublic(key: string): AppConfigMap[ConfigKeyValue]
  setConfigByKeyPublic(key: string, value: unknown): AppConfigMap[ConfigKeyValue]
}

class ConfigService implements ConfigServiceApi {
  private readonly log = Log.tag('ConfigService')
  private readonly systemConfigListeners = new Set<
    (previous: SystemConfig, next: SystemConfig) => void | Promise<void>
  >()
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
        this.systemConfig = {
          ...(value as SystemConfig),
          openAIGatewayPreference: this.systemConfig.openAIGatewayPreference,
        }
      },
    },
    [ConfigKey.BROWSER]: {
      get: () => this.browserConfig,
      set: (value) => {
        this.browserConfig = value as DesktopBrowserConfig
      },
    },
  }

  constructor(
    private readonly configStore: ConfigStoreApi,
    public readonly modelProviders: ModelProviderCollectionApi,
    options: ConfigServiceOptions = {}
  ) {
    this.isProviderScriptAvailable =
      options.isProviderScriptAvailable ??
      ((provider) => this.modelProviders.listPresets().some((preset) => preset.id === provider))
    this.refreshProviderScriptAvailability()
  }

  get chatConfig(): ChatConfig {
    return this.configStore.store.chat
  }

  set chatConfig(config: ChatConfig) {
    const current = this.configStore.store
    const preference = current.system.openAIGatewayPreference
    const explicitlySelectedGateway =
      current.chat.provider !== config.provider && isOpenAIGatewayProvider(config.provider)
    this.writeStore({
      ...current,
      chat: config,
      system: {
        ...current.system,
        openAIGatewayPreference:
          explicitlySelectedGateway && preference?.provider !== config.provider
            ? undefined
            : preference,
        providerRuntimeConfigs: current.system.providerRuntimeConfigs.map((runtime) =>
          runtime.provider === config.provider
            ? {
                ...runtime,
                defaultModel: config.model,
              }
            : runtime
        ),
      },
    })
  }

  get systemConfig(): SystemConfig {
    return this.configStore.store.system
  }

  set systemConfig(config: SystemConfig) {
    const previous = this.configStore.store.system
    this.writeStore({
      ...this.configStore.store,
      system: config,
    })
    this.notifySystemConfigChanged(previous)
  }

  /** 成功后一次保存同一连接的预设和聊天默认值，避免覆盖在途设置编辑。 */
  public rememberOpenAIGatewaySwitch(
    attempt: OpenAIGatewaySwitch,
    expectedChat: ChatConfig
  ): boolean {
    const current = this.configStore.store
    const planned = planOpenAIGatewaySelection(current.system, attempt.from.provider)
    const connectionHash = hashGatewayConnection(attempt.from)
    if (
      planned.provider !== attempt.from.provider ||
      !planned.fallback ||
      hashGatewayConnection(planned.fallback.from) !== connectionHash ||
      hashGatewayConnection(planned.fallback.to) !== hashGatewayConnection(attempt.to)
    )
      return false

    const { from, to } = planned.fallback
    const switchChat =
      current.chat.provider === from.provider &&
      current.chat.provider === expectedChat.provider &&
      current.chat.model === expectedChat.model
    const chat = switchChat ? { ...current.chat, provider: to.provider } : current.chat
    this.writeStore({
      ...current,
      chat,
      system: {
        ...current.system,
        openAIGatewayPreference: { provider: to.provider, connectionHash },
        providerRuntimeConfigs: current.system.providerRuntimeConfigs.map((config) =>
          config.provider === to.provider
            ? {
                ...config,
                baseURL: from.baseURL,
                apiKey: from.apiKey,
                defaultModel: switchChat ? chat.model : config.defaultModel || from.defaultModel,
              }
            : config
        ),
      },
    })
    this.notifySystemConfigChanged(current.system)
    return true
  }

  private notifySystemConfigChanged(previous: SystemConfig): void {
    const next = this.configStore.store.system
    for (const listener of [...this.systemConfigListeners]) {
      // 同步抛错与异步拒绝均独立报告，不能中断其他设置消费者。
      try {
        void Promise.resolve(listener(previous, next)).catch((error) => {
          this.log.error('system config listener failed', { error })
        })
      } catch (error) {
        this.log.error('system config listener failed', { error })
      }
    }
  }

  get browserConfig(): DesktopBrowserConfig {
    return this.configStore.store.browser
  }

  set browserConfig(config: DesktopBrowserConfig) {
    this.writeStore({ ...this.configStore.store, browser: config })
  }

  public onSystemConfigChanged(
    listener: (previous: SystemConfig, next: SystemConfig) => void | Promise<void>
  ): () => void {
    this.systemConfigListeners.add(listener)
    return () => this.systemConfigListeners.delete(listener)
  }

  /** 动态 provider 注册/撤销后重新对齐运行配置，并把最新 manifest 下发给 renderer。 */
  public refreshProviderScriptAvailability(): void {
    const current = this.configStore.store
    const synchronized = this.applyProviderScriptAvailability(current)
    if (synchronized !== current) this.configStore.writeStore(synchronized)
  }

  public getConfigByKeyPublic(key: string): AppConfigMap[ConfigKeyValue] {
    return this.getConfigBinding(key).get()
  }

  public setConfigByKeyPublic(key: string, value: unknown): AppConfigMap[ConfigKeyValue] {
    const binding = this.getConfigBinding(key)
    binding.set(value)

    this.log.info('config saved', { key })
    return binding.get()
  }

  private getConfigBinding(key: string): ConfigBinding {
    const binding = Object.hasOwn(this.configBindings, key)
      ? this.configBindings[key as ConfigKeyValue]
      : undefined
    if (!binding) {
      throw new AppError('VALIDATION', `不支持的配置键：${key}`)
    }

    return binding
  }

  private writeStore(store: ConfigStoreShape): void {
    this.configStore.writeStore(this.applyProviderScriptAvailability(store))
  }

  private applyProviderScriptAvailability(store: ConfigStoreShape): ConfigStoreShape {
    const supportedPresets = this.modelProviders
      .listPresets()
      .filter(isDesktopModelProviderPresetSupported)
    const knownProviderIds = new Set(supportedPresets.map(({ id }) => id))
    const registeredProviderIds = new Set(this.modelProviders.listPresets().map(({ id }) => id))
    // 插件注册晚于配置首读，暂时缺席的动态供应商仍保留其用户配置。
    const pendingProviders = store.system.providerRuntimeConfigs.filter(
      ({ provider, providerScript }) =>
        isDesktopModelProviderIdSupported(provider) &&
        !registeredProviderIds.has(provider) &&
        providerScript
    )
    const currentByProvider = new Map(
      store.system.providerRuntimeConfigs
        .filter(({ provider }) => knownProviderIds.has(provider))
        .map((runtimeConfig) => [runtimeConfig.provider, runtimeConfig] as const)
    )
    let providerRuntimeConfigsChanged =
      currentByProvider.size + pendingProviders.length !==
      store.system.providerRuntimeConfigs.length
    const providerRuntimeConfigs = this.modelProviders
      .normalizeRuntimeConfigs([])
      .filter(({ provider }) => knownProviderIds.has(provider))
      .map((fallback) => {
        const current = currentByProvider.get(fallback.provider)
        const runtimeConfig = current
          ? { ...fallback, ...current, providerScript: fallback.providerScript }
          : fallback
        if (!current || current.providerScript !== fallback.providerScript) {
          providerRuntimeConfigsChanged = true
        }
        const manifest = this.modelProviders.requireOperationalManifest(runtimeConfig.provider)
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
    providerRuntimeConfigs.push(...pendingProviders)

    // 不因插件 provider 未就绪就重置用户选择：provider-script 动态注入的 provider
    // 的可用性依赖插件异步加载/解锁，而本自愈在启动时同步先行——此刻 provider 还没
    // 注册进 preset 清单（`!knownProviderIds.has`）或 runtimeConfig 尚未 enabled 都是
    // 时序常态，不代表失效。若据此把 chat.provider 打回默认，会导致每次重启把用户选
    // 的动态 provider 静默重置成内置默认值。插件加载完成后 provider 自然可用；真正失效（插件
    // 卸载）由发送前 preflight 校验提示，绝不在此静默改写用户选择。
    if (!providerRuntimeConfigsChanged) return store

    return {
      ...store,
      system: {
        ...store.system,
        providerRuntimeConfigs,
      },
    }
  }
}
/** 创建配置业务服务；持久化由配置存储持有。 */
export function createConfigService(
  store: ConfigStoreApi,
  providers: ModelProviderCollectionApi,
  options: ConfigServiceOptions = {}
): ConfigServiceApi {
  return new ConfigService(store, providers, options)
}
