import { type ReactElement } from 'react'
import { WarningCircleIcon, XCircleIcon } from '@phosphor-icons/react'

export type ChatNoticeTone = 'running' | 'warning' | 'error'

/** 对话内 notice 条默认 tone 图标（running 无图标）。 */
export function renderChatNoticeToneIcon(
  tone: ChatNoticeTone,
  size = 16
): Nullable<ReactElement> {
  switch (tone) {
    case 'running':
      return null
    case 'warning':
      return <WarningCircleIcon size={size} weight="fill" />
    default:
      return <XCircleIcon size={size} weight="fill" />
  }
}
