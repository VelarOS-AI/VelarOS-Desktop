import { AppError } from '@velaros/core/error'

import type { ComputerToolContext } from './Types'

/**
 * Guard run before any desktop action: confirm the sidecar is available and the
 * OS permissions are granted, raising a user-readable error otherwise. This is
 * the "unavailable" surface (missing Python/deps/display/permission) made
 * visible to the model instead of a raw crash.
 *
 * Note on consent model: enabling Computer Use (an opt-in, off-by-default tool
 * category) is itself the user's authorization. We therefore do NOT pop a
 * per-action confirmation card for each click/type/key — the only remaining
 * gate is the OS-level permission (Accessibility / Screen Recording), which the
 * user grants in System Settings and which `ensureAvailable` surfaces here.
 */
export async function requireComputerAvailable(ctx: ComputerToolContext): Promise<void> {
  const availability = await ctx.computer.ensureAvailable()
  if (availability.available) return

  throw new AppError(
    'PERMISSION',
    `桌面控制当前不可用（${availability.reason}）：${availability.detail ?? '请检查 Python 依赖与系统权限。'}`
  )
}
