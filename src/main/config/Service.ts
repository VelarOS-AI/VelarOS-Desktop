import { type AppConfigMap, ConfigKey, type ConfigKeyValue } from '@velaros/core/constants/config'
import { AppError } from '@velaros/core/error'
import type { ChatConfig, SystemConfig } from '@velaros/core/types'

import type { ConfigStore } from './Store'

interface ConfigBinding {
  get: () => AppConfigMap[ConfigKeyValue]
  set: (value: any) => void
}

/**
 * 配置服务。
 *
 * ConfigStore 负责磁盘读写和 schema/default normalize；ConfigService 只保留
 * 主进程内部和 IPC 适配器需要的薄封装。
 */
class ConfigService {
  private readonly log = Log.tag('ConfigService')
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

  constructor(private readonly configStore: ConfigStore) {}

  get chatConfig(): ChatConfig {
    return this.configStore.store.chat
  }

  set chatConfig(config: ChatConfig) {
    this.configStore.writeStore({
      ...this.configStore.store,
      chat: config,
    })
  }

  get systemConfig(): SystemConfig {
    return this.configStore.store.system
  }

  set systemConfig(config: SystemConfig) {
    this.configStore.writeStore({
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
}
export { ConfigService }
