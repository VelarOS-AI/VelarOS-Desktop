import { AppError } from '@velaros/core/error'

import type { VelaTool } from '../../Types'

function resolveWorkspaceRoot(
  inputWorkspaceRoot: string | undefined,
  ctx: Parameters<VelaTool<Record<string, never>>['execute']>[1]
): string {
  const workspaceRoot =
    inputWorkspaceRoot?.trim() || ctx.system.getOverview().activeWorkspaceRoot || ''
  if (workspaceRoot.isBlank) {
    throw new AppError('VALIDATION', '需要提供 workspaceRoot，或先激活当前工作区。')
  }

  return workspaceRoot
}

export { resolveWorkspaceRoot }
