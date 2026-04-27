import { ipcMain } from 'electron'
import { IpcChannel } from '@shared/constants/ipc'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { ChatConfig, SystemConfig } from '@shared/types'
import { ConfigKey, type AppConfigMap, type ConfigKeyValue } from '@shared/constants/config'
import type { ConfigStore } from '../../storage/config/ConfigStore'

class ConfigService {
  private readonly log = Log.tag('ConfigService')

  constructor(private readonly configStore: ConfigStore) {}

  /** 直接获取聊天配置（主进程内部使用） */
  getChatConfig(): ChatConfig {
    return this.configStore.getChatConfig()
  }

  setChatConfig(config: ChatConfig): void {
    const store = this.configStore.readStore()
    store.chat = config
    this.configStore.writeStore(store)
  }

  getSystemConfig(): SystemConfig {
    return this.configStore.getSystemConfig()
  }

  setSystemConfig(config: SystemConfig): void {
    const store = this.configStore.readStore()
    store.system = config
    this.configStore.writeStore(store)
  }

  setPromptSegmentOverride(input: {
    id: string
    enabled: boolean
    reason?: string | null
  }): void {
    const id = input.id.trim()
    if (id.isBlank) {
      throw new AppError('VALIDATION', '提示词段 id 不能为空。')
    }

    const system = this.getSystemConfig()
    const overrides = system.prompt.segmentOverrides.filter((entry) => entry.id !== id)
    overrides.push({
      id,
      enabled: input.enabled,
      reason: input.reason?.trim() || null,
      updatedAt: Date.now(),
    })

    this.setSystemConfig({
      ...system,
      prompt: {
        ...system.prompt,
        segmentOverrides: overrides,
      },
    })
  }

  registerHandlers(): void {
    ipcMain.handle(IpcChannel.Config_Get, (_event, key: string) => {
      return Result.wrap(async () => {
        const normalizedKey = this.normalizeKey(key)
        return this.getConfigByKey(normalizedKey)
      })
    })

    ipcMain.handle(IpcChannel.Config_Set, (_event, key: string, value: unknown) => {
      return Result.wrap(async () => {
        const normalizedKey = this.normalizeKey(key)
        this.setConfigByKey(normalizedKey, value as AppConfigMap[typeof normalizedKey])
        this.log.info('config saved', { key: normalizedKey })
      })
    })
  }

  private getConfigByKey<K extends ConfigKeyValue>(key: K): AppConfigMap[K] {
    switch (key) {
      case ConfigKey.CHAT:
        return this.getChatConfig() as AppConfigMap[K]
      case ConfigKey.SYSTEM:
        return this.getSystemConfig() as AppConfigMap[K]
      default:
        return this.failUnsupportedKey(key)
    }
  }

  private setConfigByKey<K extends ConfigKeyValue>(key: K, value: AppConfigMap[K]): void {
    switch (key) {
      case ConfigKey.CHAT:
        this.setChatConfig(value as AppConfigMap[typeof ConfigKey.CHAT])
        return
      case ConfigKey.SYSTEM:
        this.setSystemConfig(value as AppConfigMap[typeof ConfigKey.SYSTEM])
        return
      default:
        this.failUnsupportedKey(key)
    }
  }

  private normalizeKey(key: string): ConfigKeyValue {
    if (key === ConfigKey.CHAT || key === ConfigKey.SYSTEM) {
      return key
    }

    return this.failUnsupportedKey(key)
  }

  private failUnsupportedKey(key: string): never {
    throw new AppError('VALIDATION', `不支持的配置键：${key}`)
  }
}
export { ConfigService }
