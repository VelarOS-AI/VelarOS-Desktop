import { resolve, sep } from 'node:path'

import { AppError } from '@velaros/core/error'

import { resolveSystemPathInput } from './Filesystem.js'
import type { ToolContext } from '../Types.js'

export function isPathInsideRoot(candidatePath: string, rootPath: string): boolean {
  const resolvedCandidate = resolve(candidatePath)
  const resolvedRoot = resolve(rootPath)
  if (resolvedCandidate === resolvedRoot) return true
  return resolvedCandidate.startsWith(`${resolvedRoot}${sep}`)
}

/** 写类 atomic 工具不得直接修改当前 active workspace root 内的项目文件。 */
export function assertAtomicWritePathOutsideActiveWorkspace(path: string, ctx: ToolContext): void {
  const activeRoot = ctx.system.getOverview().activeWorkspaceRoot?.trim()
  if (!activeRoot) return

  const resolvedPath = resolveSystemPathInput(path)
  if (!isPathInsideRoot(resolvedPath, activeRoot)) return

  throw new AppError(
    'VALIDATION',
    `Path is inside the active workspace root (${activeRoot}). Use workspace-edit tools instead of atomic write tools.`
  )
}
