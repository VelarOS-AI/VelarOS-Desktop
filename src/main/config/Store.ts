import { copyFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

import { Log } from '@velaros-ai/core'
import type { ModelProviderCollection } from '@velaros-ai/model'
import ElectronStoreImport from 'electron-store'

import { dataRootSchemaGuard } from '../storage/core/DataRootSchemaGuard'
import { storagePathService } from '../storage/core/PathService'

import { type ConfigMigrationEnvironment,runConfigMigrations } from './migrations'
import { ConfigStoreNormalizer, type ConfigStoreShape } from './Normalizer'
import { type PersistedConfigStoreInput,PersistedConfigStoreSchema } from './Schema'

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
  private readonly normalizer: ConfigStoreNormalizer

  constructor(
    providerCollection: ModelProviderCollection,
    /**
     * 迁移可读的环境事实（磁盘上有没有旧数据之类）。配置层自己不去读数据库：
     * 那会把「读一次配置」变成「顺手唤醒存储层」，而配置在启动里读得比谁都早。
     */
    private readonly migrationEnvironment: ConfigMigrationEnvironment
  ) {
    this.normalizer = new ConfigStoreNormalizer(providerCollection)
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
      const parsed = this.runMigrations(this.persistedStore)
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

  /**
   * 按 `configSchemaVersion` 游标补跑一次性迁移。
   *
   * 落点选在归一化**之前**：迁移写的是持久化形状，归一化只负责把它折成强类型运行态；
   * 迁移改动经既有的 `hasNormalizationChanges` 差异检测触发写回，不额外开写盘路径
   * （数据根代际门因此照样管得住迁移写入）。
   */
  private runMigrations(parsed: PersistedConfigStoreInput): PersistedConfigStoreInput {
    const { store, applied } = runConfigMigrations(parsed, this.migrationEnvironment)
    if (applied.length > 0) this.log.info('config migrations applied', { applied })
    return store
  }

  /** 配置损坏时把现有 settings.json 备份；备份失败不影响主流程。 */
  private backupCurrentSettings(originalError: unknown): void {
    try {
      const currentPath = join(this.configDir, 'settings.json')
      if (!existsSync(currentPath)) return
      const backupPath = join(this.configDir, `settings.bak.${Date.now()}.json`)
      copyFileSync(currentPath, backupPath)
      this.log.info('config backup created before reset', { backupPath })
    } catch (backupError) {
      this.log.warn('failed to backup corrupted config', { backupError, originalError })
    }
  }

  /** 写入完整配置；写入前会转换成可持久化结构。 */
  public writeStore(store: ConfigStoreShape): void {
    // schema 代际门拒写时，连 get store 的 normalization 隐性写回也要拦住：
    // 数据根属于更新版本，任何窗口内写盘都会打碎新格式。跳过写盘，读仍返回归一化值。
    if (!dataRootSchemaGuard.isWritable()) {
      this.log.warn('data root schema gate blocked config write; skipping settings.json write')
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
    )
  }
}

export { ConfigStore }
export type { ConfigStoreShape }
