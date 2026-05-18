import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { writeFileAtomically } from '../utils/atomicWrite'

import type { ArchGuardLogger } from './logger'

/**
 * 提供给 `ViolationInput.applyFix` 的最小 IO 面：统一走仓库根相对路径，写盘原子化。
 */
interface FixContext {
  readonly rootDir: string
  readonly log: ArchGuardLogger
  /** `rootDir` + 相对 POSIX 路径 → 绝对路径。 */
  resolveFile(relativePosix: string): string
  readTextFile(relativePosix: string): string
  writeTextFile(relativePosix: string, content: string): void
}

function createFixContext(rootDir: string, log: ArchGuardLogger): FixContext {
  return {
    rootDir,
    log,
    resolveFile(relativePosix: string): string {
      return resolve(rootDir, relativePosix)
    },
    readTextFile(relativePosix: string): string {
      return readFileSync(resolve(rootDir, relativePosix), 'utf-8')
    },
    writeTextFile(relativePosix: string, content: string): void {
      writeFileAtomically(resolve(rootDir, relativePosix), content)
    },
  }
}

export { createFixContext }
export type { FixContext }
