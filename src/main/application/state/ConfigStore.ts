import { randomUUID } from 'node:crypto'
import { copyFileSync, readFileSync } from 'node:fs'

import { isPlainObject, Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { writeJsonFileAtomicallySync } from '@velaros-ai/velaros/core/utils/FilePersistence'

import { PersistedConfigStoreSchema } from '../../domain/rules/ConfigSchema'
import type { ConfigStoreShape } from '../../domain/types/ConfigTypes'
import type { ConfigNormalizerApi } from '../services/ConfigNormalizer'

/** 组装层提供配置位置、当前模型目录的归一化器与数据目录写入许可。 */
interface ConfigStoreOptions {
  filePath: string
  normalizer: ConfigNormalizerApi
  isWritable(): boolean
}

/** 配置快照和同步原子持久化；失败写入必须向调用方报告。 */
export interface ConfigStoreApi {
  readonly store: ConfigStoreShape
  writeStore(store: ConfigStoreShape): void
}

class ConfigStore implements ConfigStoreApi {
  private readonly log = Log.tag('ConfigStore')

  public constructor(private readonly options: ConfigStoreOptions) {}

  public get store(): ConfigStoreShape {
    let source: string
    try {
      source = readFileSync(this.options.filePath, 'utf8')
    } catch (error) {
      if (!(isPlainObject(error) && error.code === 'ENOENT')) throw error
      const defaults = this.options.normalizer.defaultStore
      if (this.options.isWritable()) this.writeNormalizedStore(defaults)
      return structuredClone(defaults)
    }
    let value: unknown
    try {
      value = JSON.parse(source)
    } catch (error) {
      return this.recoverCorruptSettings(error)
    }
    const parsed = PersistedConfigStoreSchema.safeParse(value)
    if (!parsed.success) return this.recoverCorruptSettings(parsed.error)
    // 目录解析与写盘失败不属于配置损坏，必须保留原始文件并报告真实错误。
    const normalized = this.options.normalizer.normalizeStore(parsed.data)
    if (JSON.stringify(value) !== JSON.stringify(normalized) && this.options.isWritable())
      this.writeNormalizedStore(normalized)
    return structuredClone(normalized)
  }

  public writeStore(store: ConfigStoreShape): void {
    if (!this.options.isWritable())
      throw new AppError('FORBIDDEN', 'The data root does not permit configuration writes.')
    const parsed = PersistedConfigStoreSchema.parse(structuredClone(store))
    const normalized = this.options.normalizer.normalizeStore(parsed)
    this.writeNormalizedStore(normalized)
  }

  /** 调用方已校验写许可和快照；内部读回写不再重复解析模型目录。 */
  private writeNormalizedStore(store: ConfigStoreShape): void {
    writeJsonFileAtomicallySync(this.options.filePath, store, {
      space: 2,
      trailingNewline: true,
      mode: 0o600,
    })
  }

  private recoverCorruptSettings(error: unknown): ConfigStoreShape {
    this.log.warn('Invalid settings file', error)
    const defaults = this.options.normalizer.defaultStore
    if (this.options.isWritable()) {
      // 备份完成才替换损坏内容；备份或写入失败时保留原文件并向上报告。
      const backupPath = `${this.options.filePath}.bak.${Date.now()}.${randomUUID()}`
      copyFileSync(this.options.filePath, backupPath)
      this.writeNormalizedStore(defaults)
      this.log.info('Settings recovered from defaults after backup', { backupPath })
    }
    return structuredClone(defaults)
  }
}

/** 创建只拥有配置文件读写的存储实例。 */
export function createConfigStore(options: ConfigStoreOptions): ConfigStoreApi {
  return new ConfigStore(options)
}
