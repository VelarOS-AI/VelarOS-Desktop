import { readFileSync } from 'node:fs'

import { isPlainObject } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { writeJsonFileAtomicallySync } from '@velaros-ai/velaros/core/utils/FilePersistence'

import { userFacingError } from '@shared/UserFacingError'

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
      throw this.invalidSettings(error)
    }
    const parsed = PersistedConfigStoreSchema.safeParse(value)
    if (!parsed.success) throw this.invalidSettings(parsed.error)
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

  private invalidSettings(error: unknown): AppError {
    return userFacingError(
      'VALIDATION',
      `Invalid configuration file: ${this.options.filePath}`,
      { key: 'errors.config.invalidFile', params: { path: this.options.filePath } },
      { cause: error, context: { configPath: this.options.filePath } }
    )
  }
}

/** 创建只拥有配置文件读写的存储实例。 */
export function createConfigStore(options: ConfigStoreOptions): ConfigStoreApi {
  return new ConfigStore(options)
}
