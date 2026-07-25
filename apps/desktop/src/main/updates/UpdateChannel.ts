import { AppError } from '@velaros-ai/core/error'
import type { DesktopUpdateChannel } from '@velaros-ai/core/types'

export function resolveDesktopUpdateChannel(value: unknown): DesktopUpdateChannel {
  if (value === 'stable' || value === 'canary') return value
  throw new AppError('VALIDATION', `Desktop 安装包包含无效更新通道：${String(value)}`)
}
