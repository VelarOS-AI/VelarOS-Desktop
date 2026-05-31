import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** 一次性临时目录句柄，测试结束后调用 cleanup 删除。 */
export interface TempWorkspace {
  readonly path: string
  readonly cleanup: () => void
}

/**
 * 创建隔离的临时工作目录。
 *
 * 用于需要真实文件系统的 App 测试（storage / workspace / 文件写入安全等），
 * 避免在仓库内留下产物或测试之间相互污染。
 */
export function createTempWorkspace(prefix = 'velaros-test-'): TempWorkspace {
  const path = mkdtempSync(join(tmpdir(), prefix))
  return {
    path,
    cleanup: (): void => rmSync(path, { recursive: true, force: true }),
  }
}
