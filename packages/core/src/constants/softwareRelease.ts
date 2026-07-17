import type { DesktopUpdateChannel } from '@velaros/core/types'

export const DesktopUpdateChannels = [
  'stable',
  'beta',
  'canary',
] as const satisfies readonly DesktopUpdateChannel[]

export function isDesktopUpdateChannel(value: unknown): value is DesktopUpdateChannel {
  return DesktopUpdateChannels.includes(value as DesktopUpdateChannel)
}
