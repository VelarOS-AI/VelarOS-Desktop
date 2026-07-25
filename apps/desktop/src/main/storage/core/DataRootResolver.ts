import { resolve } from 'node:path'

import { isString } from '@velaros-ai/core'

/**
 * 数据根解析器（零 Electron）。
 *
 * 数据根 = 进程锁 / schema 版本门 / SQLite / folders.json / 会话存储的单一父目录。
 * 全仓只此一处决定它落在哪里，解析次序固定：
 *
 *   1. `--data-root <path>` / `--data-root=<path>` 命令行 flag（本地/预发覆盖，最高优先）；
 *   2. `VELAROS_DATA_ROOT` 环境变量；
 *   3. 宿主注入的平台默认（Desktop：prod=userData，dev=cwd/.data）。
 *
 * 本体不依赖 Electron：平台默认由宿主计算后作为值注入，将来随 kernel-data 入包，
 * headless / kernel serve 可注入 `~/.velaros` 等自有默认。flag / env 的相对路径按
 * 进程 cwd 绝对化，保证下游一律拿到绝对路径。
 */

/** `--data-root` flag 名。 */
const DATA_ROOT_FLAG = '--data-root'
/** 数据根环境变量键。 */
const DATA_ROOT_ENV_KEY = 'VELAROS_DATA_ROOT'

interface DataRootResolverInput {
  /** 进程参数（通常 `process.argv`）；解析 `--data-root=<path>` 与 `--data-root <path>`。 */
  readonly argv: readonly string[]
  /** 环境变量表（通常 `process.env`）；读取 `VELAROS_DATA_ROOT`。外部 API 交界，值可缺省。 */
  readonly env: Readonly<Record<string, string | undefined>>
  /** 宿主注入的平台默认数据根（Desktop：prod=userData，dev=cwd/.data）。 */
  readonly platformDefault: string
}

/** 按固定次序解析数据根目录：flag > env > 宿主默认。 */
export function resolveDataRoot(input: DataRootResolverInput): string {
  const flagValue = readDataRootFlag(input.argv)
  if (flagValue) return resolve(flagValue)

  const envValue = trimToNull(input.env[DATA_ROOT_ENV_KEY])
  if (envValue) return resolve(envValue)

  return input.platformDefault
}

/** 从 argv 提取 `--data-root` 的取值；缺省或空白返回 null。 */
function readDataRootFlag(argv: readonly string[]): Nullable<string> {
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg) continue

    if (arg.startsWith(`${DATA_ROOT_FLAG}=`))
      return trimToNull(arg.slice(DATA_ROOT_FLAG.length + 1))

    if (arg === DATA_ROOT_FLAG) {
      // 取下一个参数作为值；下一个是另一个 flag 或缺失则视为未提供。
      const next = argv[index + 1]
      if (next && !next.startsWith('-')) return trimToNull(next)
      return null
    }
  }
  return null
}

/** 外部 API 交界的缺省归一：undefined / 空白 → null，否则去空白。 */
function trimToNull(value: LooseOptional<string>): Nullable<string> {
  if (!isString(value)) return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

export type { DataRootResolverInput }
