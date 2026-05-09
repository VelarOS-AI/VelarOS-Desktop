import ElectronStoreImport from 'electron-store'
import { storagePathService } from '../core/PathService'
import { PersistedConfigStoreSchema, type PersistedConfigStoreInput } from './configSchemas'
import { ConfigStoreNormalizer, type ConfigStoreShape } from './ConfigStoreNormalizer'

const ElectronStoreCtor: typeof ElectronStoreImport =
  (
    ElectronStoreImport as typeof ElectronStoreImport & {
      default?: typeof ElectronStoreImport
    }
  ).default ?? ElectronStoreImport

/**
 * 配置存储。
 *
 * 基于 electron-store 持久化 settings.json，并通过 ConfigStoreNormalizer 做 schema 校验、
 * 默认值补齐、旧配置归一化和 API Key 环境变量兜底。
 */
class ConfigStore {
  private readonly log = Log.tag('ConfigStore')
  private readonly configDir: string
  private readonly electronStore: ElectronStoreImport<PersistedConfigStoreInput>
  private readonly normalizer = new ConfigStoreNormalizer()

  constructor() {
    this.configDir = storagePathService.getConfigDir()
    this.electronStore = new ElectronStoreCtor<PersistedConfigStoreInput>({
      accessPropertiesByDotNotation: false,
      clearInvalidConfig: false,
      cwd: this.configDir,
      name: 'settings',
    })
  }

  /**
   * 读取完整配置。
   *
   * 如果归一化结果和磁盘内容不同，会顺手写回，完成轻量配置迁移。
   */
  get store(): ConfigStoreShape {
    try {
      const parsed = this.persistedStore
      const normalized = this.normalizer.normalizeStore(parsed)

      if (this.normalizer.hasNormalizationChanges(parsed, normalized)) {
        this.writeStore(normalized)
      }

      return this.normalizer.cloneValue(normalized)
    } catch (error) {
      this.log.warn('failed to read config, using defaults', error)
      return this.normalizer.defaultStore
    }
  }

  /** 写入完整配置；写入前会转换成可持久化结构。 */
  writeStore(store: ConfigStoreShape): void {
    if (process.env.VELAROS_RUNTIME_TARGET_CONFIG_READONLY === '1') {
      this.log.debug('config is readonly in runtime target, skipping write')
      return
    }
    storagePathService.getConfigDir()
    this.electronStore.store = this.normalizer.toPersistedStore(store)
  }

  /** 从 electron-store 读取原始配置并用 zod 做基础校验。 */
  private get persistedStore(): PersistedConfigStoreInput {
    return PersistedConfigStoreSchema.parse(
      this.normalizer.cloneValue(this.electronStore.store)
    ) as PersistedConfigStoreInput
  }
}

export { ConfigStore }
export type { ConfigStoreShape }
