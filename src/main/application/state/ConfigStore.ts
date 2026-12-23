import { readFileSync, unwatchFile, watchFile } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

import { isPlainObject, Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { writeJsonFileAtomicallySync } from '@velaros-ai/velaros/core/utils/FilePersistence'

import { userFacingError } from '@shared/UserFacingError'

import { PersistedConfigStoreSchema } from '../../domain/rules/ConfigSchema'
import type { ConfigStoreShape } from '../../domain/types/ConfigTypes'
import type { ConfigNormalizerApi } from '../services/ConfigNormalizer'

/** 组装层提供配置位置、当前模型目录的归一化器。 */
interface ConfigStoreOptions {
  filePath: string
  normalizer: ConfigNormalizerApi
}

/** 配置快照和同步原子持久化；失败写入必须向调用方报告。 */
export interface ConfigStoreApi {
  readonly store: ConfigStoreShape
  watchExternalChanges(
    listener: (previous: ConfigStoreShape, next: ConfigStoreShape) => void
  ): () => void
  writeStore(store: ConfigStoreShape): void
}

class ConfigStore implements ConfigStoreApi {
  private observed?: ConfigStoreShape
  private observedSource?: string
  private listener?: (previous: ConfigStoreShape, next: ConfigStoreShape) => void

  public watchExternalChanges(
    listener: (previous: ConfigStoreShape, next: ConfigStoreShape) => void
  ): () => void {
    this.observed = this.store
    this.listener = listener
    const reload = (): void => {
      try {
        // 编辑器可以原子替换文件，短暂缺失时等待下次有效保存。
        this.readExistingStore(readFileSync(this.options.filePath, 'utf8'))
      } catch (error) {
        Log.tag('ConfigStore').warn('无法读取修改后的配置文件', { error })
      }
    }
    watchFile(this.options.filePath, { interval: 300, persistent: false }, reload)
    return () => {
      unwatchFile(this.options.filePath, reload)
      this.listener = undefined
      this.observed = undefined
      this.observedSource = undefined
    }
  }

  public constructor(private readonly options: ConfigStoreOptions) {}

  public get store(): ConfigStoreShape {
    let source: string
    try {
      source = readFileSync(this.options.filePath, 'utf8')
    } catch (error) {
      if (!(isPlainObject(error) && error.code === 'ENOENT')) throw error
      if (this.observed) return structuredClone(this.observed)
      const defaults = this.options.normalizer.defaultStore
      this.writeNormalizedStore(defaults)
      return structuredClone(defaults)
    }
    try {
      return this.readExistingStore(source)
    } catch (error) {
      if (
        !this.observed ||
        !(error instanceof AppError) ||
        error.context.configPath !== this.options.filePath
      )
        throw error
      return structuredClone(this.observed)
    }
  }

  private readExistingStore(source: string): ConfigStoreShape {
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
    if (JSON.stringify(value) !== JSON.stringify(normalized)) this.writeNormalizedStore(normalized)
    if (this.listener && source !== this.observedSource) {
      const previous = this.observed
      this.observed = normalized
      this.observedSource = source
      if (previous && !isDeepStrictEqual(previous, normalized)) this.listener(previous, normalized)
    }
    return structuredClone(normalized)
  }

  public writeStore(store: ConfigStoreShape): void {
    // 写入前重新检查磁盘，避免用窗口快照覆盖编辑器尚未保存完整的 JSON。
    if (this.listener) {
      const source = readFileSync(this.options.filePath, 'utf8')
      if (source !== this.observedSource) this.readExistingStore(source)
    }
    const parsed = PersistedConfigStoreSchema.parse(structuredClone(store))
    const normalized = this.options.normalizer.normalizeStore(parsed)
    this.writeNormalizedStore(normalized)
    if (this.listener) {
      this.observed = normalized
      this.observedSource = undefined
    }
  }

  /** 调用方已校验快照；内部读回写不再重复解析模型目录。 */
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
