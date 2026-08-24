import { AppError } from '@velaros-ai/core/error'

/** 静态 IPC 常驻注册，但每次调用都必须重新回查 CLI Mod 的领域激活真值。 */
export function assertCliConnectorsModActive(active: boolean): void {
  if (!active) throw new AppError('UNAVAILABLE', 'CLI Connectors Mod 当前未启用。')
}
