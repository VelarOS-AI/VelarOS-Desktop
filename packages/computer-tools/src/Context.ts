import { AppError } from '@velaros/core/error'

import type { ComputerToolContext } from './Types'

/**
 * Guard run before any desktop action: confirm the sidecar is available and the
 * OS permissions are granted, raising a user-readable error otherwise. This is
 * the "unavailable" surface (missing Python/deps/display/permission) made
 * visible to the model instead of a raw crash.
 */
export async function requireComputerAvailable(ctx: ComputerToolContext): Promise<void> {
  const availability = await ctx.computer.ensureAvailable()
  if (availability.available) return

  throw new AppError(
    'PERMISSION',
    `桌面控制当前不可用（${availability.reason}）：${availability.detail ?? '请检查 Python 依赖与系统权限。'}`
  )
}

/**
 * Route an actuating desktop action (click/type/key/move) through the host
 * confirmation flow. Desktop control is high-risk, so every actuation requires
 * an approval card unless the session already approved the same risk scope.
 */
export async function confirmComputerAction(
  ctx: ComputerToolContext,
  message: string
): Promise<void> {
  if (!ctx.execution) {
    throw new AppError('PERMISSION', '当前执行上下文不支持桌面控制确认流程。')
  }

  await ctx.execution.awaitConfirmation(message, ctx.abortSignal, {
    approvalRisk: 'high',
    riskScope: 'computer:control',
  })
}
