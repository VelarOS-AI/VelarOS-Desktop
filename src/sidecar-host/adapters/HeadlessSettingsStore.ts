import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'

import { isPlainObject } from '@velaros-ai/core'
import { writeTextFileAtomicallySync } from '@velaros-ai/core/utils/FilePersistence'

/**
 * `electron-store` 的同形纯 Node 替身（`build:sidecar` 在打包时把 `electron-store` 别名到本文件）。
 *
 * 目标是 0002 规格 §2 那一行的字面意思：**格式不变，零迁移**。Electron 产品与 sidecar 读写
 * 同一个 `settings.json`，任何一侧多写一个空格、少写一个字段、换一种缩进，都会在下一次
 * 「另一侧读→归一化→写回」时变成一次无声的整文件重写。因此本类逐条对齐 `conf@15` 的行为：
 *
 *  - 路径 `resolve(cwd, "<name>.json")`（`electron-store` 传 `name: 'settings'`）；
 *  - 序列化 `JSON.stringify(value, undefined, '\t')`——**制表符缩进、无尾换行**；
 *  - 读取失败按 `ENOENT` → 空对象，其余错误原样抛给调用方（`ConfigStore` 自有损坏兜底）；
 *  - 写入走 `writeTextFileAtomicallySync`（与 `atomically` 同语义：同目录临时文件 + rename，
 *    读者要么看到旧的完整文件，要么看到新的完整文件，不会看到半截）；
 *  - 整表赋值时保留磁盘上既有的 `__internal__`（`conf` 的迁移游标在那儿；sidecar 不用它，
 *    但把别人的字段吃掉就是数据丢失）。
 *
 * 不实现的部分同样是刻意的：`get/set/delete/onDidChange/openInEditor/watch/加密/schema`
 * 在 `ConfigStore` 的调用面上一个都没有出现，实现它们等于凭空多一份要跟 upstream 对齐的行为。
 */

/** `conf` 的内部字段名；整表写入时必须原样保留磁盘上已有的这一格。 */
const InternalStateKey = '__internal__'
/** `conf` 的默认配置文件权限位。 */
const ConfigFileMode = 0o666

interface HeadlessSettingsStoreOptions {
  /** 配置目录；`electron-store` 已把它绝对化，这里再兜一次以防相对路径落到 cwd。 */
  readonly cwd: string
  /** 文件名主干，最终文件是 `<cwd>/<name>.json`。 */
  readonly name?: string
}

class HeadlessSettingsStore<StoreShape extends Record<string, unknown>> {
  /** 配置文件绝对路径；与 `electron-store` 的 `path` 同名同义。 */
  public readonly path: string

  constructor(options: HeadlessSettingsStoreOptions) {
    const configName = options.name ?? 'config'
    const cwd = isAbsolute(options.cwd) ? options.cwd : resolve(process.cwd(), options.cwd)
    this.path = join(cwd, `${configName}.json`)
  }

  /** 读取整表；文件缺席返回空表（与 `conf` 的 ENOENT 分支一致）。 */
  public get store(): StoreShape {
    const raw = this.readFileOrNull()
    if (raw === null) return this.createEmptyStore()

    const parsed: unknown = JSON.parse(raw)
    if (!isPlainObject(parsed)) return this.createEmptyStore()

    return Object.assign(this.createEmptyStore(), parsed)
  }

  /** 整表写入；保留磁盘上既有的 `__internal__`，再原子落盘。 */
  public set store(value: StoreShape) {
    const next: Record<string, unknown> = { ...value }
    if (!Object.hasOwn(next, InternalStateKey)) {
      const preserved = this.readInternalState()
      if (preserved !== null) next[InternalStateKey] = preserved
    }
    this.ensureDirectory()
    // 序列化在这里而不是交给 writeJsonFile*：制表符缩进是与 `conf` 逐字节对齐的那一点，
    // 而 JSON 写入助手只接受数字 space。
    writeTextFileAtomicallySync(this.path, JSON.stringify(next, undefined, '\t'), {
      mode: ConfigFileMode,
    })
  }

  /** 无原型空表：`conf` 用 `Object.create(null)`，避免 settings.json 里的键碰到原型链。 */
  private createEmptyStore(): StoreShape {
    return Object.create(null) as StoreShape
  }

  /** 读取文件内容；仅 ENOENT 归一成 null，其余 IO 错误原样抛给调用方。 */
  private readFileOrNull(): Nullable<string> {
    try {
      return readFileSync(this.path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        this.ensureDirectory()
        return null
      }
      throw error
    }
  }

  /** 读出磁盘上已有的 `__internal__`；文件缺席、损坏或没有这一格都返回 null。 */
  private readInternalState(): Nullable<unknown> {
    let raw: Nullable<string>
    try {
      raw = this.readFileOrNull()
    } catch (error) {
      // 保留既有内部状态是尽力而为：文件此刻读不出来时按「没有可保留的」处理，
      // 真正的损坏兜底在 ConfigStore（备份 + 重置）那一层，这里不重复判决。
      void error
      return null
    }
    if (raw === null) return null

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (error) {
      void error
      return null
    }
    if (!isPlainObject(parsed)) return null
    return Object.hasOwn(parsed, InternalStateKey) ? parsed[InternalStateKey] : null
  }

  /** 目录可能在两次写之间被删掉；每次落盘前补建。 */
  private ensureDirectory(): void {
    mkdirSync(dirname(this.path), { recursive: true })
  }
}

export default HeadlessSettingsStore
export { HeadlessSettingsStore }
export type { HeadlessSettingsStoreOptions }
