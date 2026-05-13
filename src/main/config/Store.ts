import { copyFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import ElectronStoreImport from 'electron-store'
import { storagePathService } from '../storage/core/PathService'
import { PersistedConfigStoreSchema, type PersistedConfigStoreInput } from '@velaros/agent-runtime'
import { ConfigStoreNormalizer, type ConfigStoreShape } from '@velaros/agent-runtime'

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
      // 配置文件损坏：先把现有 settings.json 备份到 settings.bak.<ts>.json，
      // 再写回默认配置；这样既不会让用户失去原始内容用于排查，也能让应用继续启动。
      this.backupCurrentSettings(error)
      this.log.warn('failed to read config, resetting to defaults', error)
      const defaults = this.normalizer.defaultStore
      try {
        this.writeStore(defaults)
      } catch (writeError) {
        this.log.warn('failed to persist default config after reset', writeError)
      }
      return this.normalizer.cloneValue(defaults)
    }
  }

  /** 配置损坏时把现有 settings.json 备份；备份失败不影响主流程。 */
  private backupCurrentSettings(originalError: unknown): void {
    if (process.env.VELAROS_RUNTIME_TARGET_CONFIG_READONLY === '1') {
      return
    }
    try {
      const currentPath = join(this.configDir, 'settings.json')
      if (!existsSync(currentPath)) {
        return
      }
      const backupPath = join(this.configDir, `settings.bak.${Date.now()}.json`)
      copyFileSync(currentPath, backupPath)
      this.log.info('config backup created before reset', { backupPath })
    } catch (backupError) {
      this.log.warn('failed to backup corrupted config', { backupError, originalError })
    }
  }

  /** 写入完整配置；写入前会转换成可持久化结构。 */
  writeStore(store: ConfigStoreShape): void {
    if (process.env.VELAROS_RUNTIME_TARGET_CONFIG_READONLY === '1') {
      // 运行目标（self-iteration target / runtime target）必须只读，避免把宿主配置写花。
      this.log.debug('config is readonly in runtime target, skipping write')
      return
    }
    // 仅为副作用调用：确保配置目录存在；electron-store 自己不会创建多层父目录。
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
