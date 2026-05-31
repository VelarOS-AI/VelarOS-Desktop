import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * 在系统临时目录下开一个一次性 scratch 目录运行 `fn`，结束后无论成败都清理。
 *
 * 供需要临时落盘（如 git 隔离 index 文件）但不属于持久化存储的主进程逻辑使用——
 * 文件访问集中在 storage 层，业务模块不直接 import node:fs。
 */
export async function withTempScratchDir<T>(
  prefix: string,
  fn: (dir: string) => Promise<T>
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
