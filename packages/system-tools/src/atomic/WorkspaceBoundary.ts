import { resolve, sep } from 'node:path'

import { AppError } from '@velaros/core/error'

import type { ToolContext } from '../Types.js'

import { resolveSystemPathInput } from './Filesystem.js'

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

export function assertBashCwdOutsideActiveWorkspace(
  cwd: string | undefined,
  ctx: ToolContext
): void {
  if (!ctx.hasWorkspaceRoot?.()) return

  const activeRoot = ctx.system.getOverview().activeWorkspaceRoot?.trim()
  if (!activeRoot) return

  if (!cwd?.trim()) {
    throw new AppError(
      'VALIDATION',
      `bash 当前有 active workspace root (${activeRoot})，未显式 cwd 的命令可能绕过工作区门控；请改用 ws_run_command，或为系统级命令传入工作区外 cwd。`
    )
  }

  const resolvedCwd = resolveSystemPathInput(cwd)
  if (!isPathInsideRoot(resolvedCwd, activeRoot)) return

  throw new AppError(
    'VALIDATION',
    `bash cwd 位于 active workspace root (${activeRoot}) 内；请改用 ws_run_command。`
  )
}
