import { type AppConfigMap, ConfigKey, type ConfigKeyValue } from '@shared/constants/config'
import { AppError } from '@shared/error'
import type { ChatConfig, SystemConfig } from '@shared/types'

import type { ConfigStore } from './Store'

interface ConfigBinding {
  get: () => AppConfigMap[ConfigKeyValue]
  set: (value: unknown) => void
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

  /**
   * 按 prompt segment id 持久化启停覆盖。
   *
   * Agent 构建 system prompt 时会读取 system.prompt.segmentOverrides：
   * enabled=false 的段会被跳过，并把 reason 展示到 prompt trace/调试面板里。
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

  public setConfigByKeyPublic(key: string, value: unknown): void {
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
