import { isBlank, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { ChatProviderId, ModelProviderCollectionApi } from '@velaros-ai/model'

import type {
  DesktopBrowserConfig,
  DesktopProjectConfig,
  ModSettingsValuesByMod,
  ModSettingValue,
  SystemConfig,
} from '@velaros/ipc'
import type { ChatConfig } from '@velaros/ipc'
import { type AppConfigMap, ConfigKey, type ConfigKeyValue } from '@velaros/ipc'
import { isDesktopModelProviderPresetSupported } from '@shared/model/DesktopModelCatalog'
import { userFacingError } from '@shared/errors/UserFacingError'

import type { ConfigStoreApi } from '../state/ConfigStore'
import type { ConfigStoreShape, ConfigBinding } from '../../domain/types/ConfigTypes'

export interface ConfigServiceOptions {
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
  projectConfig: DesktopProjectConfig
  browserConfig: DesktopBrowserConfig
  onSystemConfigChanged(
    listener: (previous: SystemConfig, next: SystemConfig) => void | Promise<void>
  ): () => void
  getDisabledAppResourcePlugins(): SystemConfig['appResourcePlugins']['disabled']
  setAppResourcePluginEnabled(
    id: SystemConfig['appResourcePlugins']['disabled'][number],
    enabled: boolean
  ): SystemConfig['appResourcePlugins']['disabled']
  refreshProviderScriptAvailability(): void
  selectChatProviderDefault(provider: ChatProviderId, model?: string): void
  getConfigByKeyPublic(key: string): AppConfigMap[ConfigKeyValue]
  setConfigByKeyPublic(key: string, value: unknown): void
  getModSettings(): ModSettingsValuesByMod
  readModSettings(modId: string): Readonly<Record<string, unknown>>
  patchModSettings(
    modId: string,
    values: Readonly<Record<string, ModSettingValue>>
  ): ModSettingsValuesByMod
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
        this.systemConfig = value as SystemConfig
      },
    },
    [ConfigKey.PROJECT]: {
      get: () => this.projectConfig,
      set: (value) => {
        this.projectConfig = value as DesktopProjectConfig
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
    this.writeStore({
      ...this.configStore.store,
      chat: config,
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

  get projectConfig(): DesktopProjectConfig {
    return this.configStore.store.project
  }

  set projectConfig(config: DesktopProjectConfig) {
    this.writeStore({ ...this.configStore.store, project: config })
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
   * 把刚完成安装并成功注册的 provider-script 设为聊天默认服务商。
   *
   * 这属于插件激活事务的一部分，不能留给某一个 renderer 页面补写：否则关闭引导页、
   * 从设置页安装，或安装完成时页面被切走，都会出现“脚本已安装但聊天仍沿用旧服务商”。
   */
  public selectChatProviderDefault(provider: ChatProviderId, model?: string): void {
    const manifest = this.modelProviders.requireOperationalManifest(provider)
    if (!isDesktopModelProviderPresetSupported(manifest)) {
      throw userFacingError('VALIDATION', `不支持的模型 provider：${provider}`, {
        key: 'errors.model.unsupportedProvider',
        params: { provider },
      })
    }
    if (manifest.adapterKind === 'provider-script' && !this.isProviderScriptAvailable(provider)) {
      throw new AppError('UNAVAILABLE', `${manifest.label} provider script 尚未就绪。`)
    }

    this.chatConfig = {
      ...this.chatConfig,
      provider,
      apiKey: manifest.defaultApiKey ?? '',
      baseURL: manifest.defaultBaseURL,
      model: this.modelProviders.resolveModel(
        provider,
        model?.trim() || this.modelProviders.requireCatalog(provider).defaultModel
      ),
    }
  }

  public getConfigByKeyPublic(key: string): AppConfigMap[ConfigKeyValue] {
    return this.getConfigBinding(key).get()
  }

  public setConfigByKeyPublic(key: string, value: unknown): void {
    this.getConfigBinding(key).set(value)

    this.log.info('config saved', { key })
  }

  /** mod 设置值全量分片（`mods.<modId>.*`），原样保真。 */
  public getModSettings(): ModSettingsValuesByMod {
    return this.configStore.store.mods
  }

  /**
   * 单个 mod 的设置分片只读快照——`ui.settings` 贡献轴的**运行态读出口**。
   *
   * 在这条方法出现之前，`mods.<modId>.*` 只有设置页自己读得回来：用户拨动一个 mod 声明的开关，
   * 值确实落了盘，然后没有任何运行态读者。装配层把本方法包成 `DesktopAgentModSettingsPort`
   * 交给 mod 投影落点，闭环才成立。
   *
   * **现取现用不缓存**：调用方每次都拿到当下的值，因此不需要额外的 change 事件，也不会出现
   * 「设置页显示 A、运行态用着 B」的分叉。
   */
  public readModSettings(modId: string): Readonly<Record<string, unknown>> {
    return this.configStore.store.mods[modId.trim()] ?? {}
  }

  /**
   * 只合并进一个 mod 的分片，其余 mod 一字不动。
   *
   * 为什么不复用 chat/system 那种整块替换：那是单 owner 的大对象，而 `mods` 是多 owner
   * 共享容器——整块写会让两个设置区的并发保存互相覆盖。分片写是这条通道存在的全部理由。
   * 同一 mod 内也是**合并**而非替换：调用方只传它改动的键，声明里其余字段的既有值（含
   * 已被移除字段的孤儿值）都留着。
   */
  public patchModSettings(
    modId: string,
    values: Readonly<Record<string, ModSettingValue>>
  ): ModSettingsValuesByMod {
    const trimmedId = modId.trim()
    if (isBlank(trimmedId)) throw new AppError('VALIDATION', 'mod id 不能为空')

    const store = this.configStore.store
    const mods: Record<string, Readonly<Record<string, unknown>>> = {
      ...store.mods,
      [trimmedId]: { ...store.mods[trimmedId], ...values },
    }
    this.writeStore({ ...store, mods })
    this.log.info('mod settings saved', { modId: trimmedId, keys: Object.keys(values) })
    return mods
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
      ({ provider, providerScript }) => !registeredProviderIds.has(provider) && providerScript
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
