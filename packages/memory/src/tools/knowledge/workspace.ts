import { isBlank } from '@velaros/core'
import { AppError } from '@velaros/core/error'

import type { VelaTool } from '../../Types'

async function resolveWorkspaceRoot(
  inputWorkspaceRoot: string | undefined,
  ctx: Parameters<VelaTool<Record<string, never>>['execute']>[1]
): Promise<string> {
  const overview = await ctx.system.getOverview()
  const workspaceRoot =
    inputWorkspaceRoot?.trim() || overview.activeWorkspaceRoot || ''
  if (isBlank(workspaceRoot)) {
    throw new AppError('VALIDATION', '需要提供 workspaceRoot，或先激活当前工作区。')
  }

  return workspaceRoot
}

export { resolveWorkspaceRoot }
