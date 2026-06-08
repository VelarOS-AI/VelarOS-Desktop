import { Text } from '@velaros/ui/primitives/display/Text'
import { BubbleTooltip } from '@velaros/ui/primitives/overlays/Tooltip'
import { QuestionMarkIcon } from '@phosphor-icons/react'
import type { ComponentType, ReactElement, ReactNode } from 'react'

import type { BrowserControlMode } from '@velaros/core/types'
import type { MessageKey } from '@/i18n'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

export const BrowserControlModeOptions: Array<{
  value: BrowserControlMode
  labelKey: MessageKey
}> = [
  {
    value: 'code-first',
    labelKey: 'chat.composerBrowserControlMode_code-first',
  },
  {
    value: 'screen-first',
    labelKey: 'chat.composerBrowserControlMode_screen-first',
  },
]

export function formatComposerMenuItemHelp(
  help: string,
  options: { experimental?: boolean; experimentalLabel?: string } = {}
): string {
  const { experimental = false, experimentalLabel } = options
  if (!experimental || !experimentalLabel) return help

  const prefix = `${experimentalLabel}: `
  return help.startsWith(prefix) ? help : `${prefix}${help}`
}

export function ComposerMenuItemIcon({
  icon: Icon,
  size = 14,
  experimental = false,
}: {
  icon: ComponentType<{ size?: number; className?: string }>
  size?: number
  experimental?: boolean
}): ReactElement {
  return (
    <Icon
      size={size}
      className={experimental ? styles.composerMenuItemExperimentalIcon : undefined}
    />
  )
}

export function ComposerMenuHelpIcon({
  content,
}: {
  content: string
}): ReactElement {
  return (
    <BubbleTooltip
      content={content}
      ariaLabel={content}
      side="top"
      align="center"
      sideOffset={8}
    >
      <span
        className={styles.composerMenuHelpButton}
        tabIndex={0}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <QuestionMarkIcon size={10} weight="bold" />
      </span>
    </BubbleTooltip>
  )
}

export function ComposerMenuItemBody({
  label,
  help,
  experimental = false,
  experimentalLabel,
}: {
  label: ReactNode
  help?: string
  experimental?: boolean
  experimentalLabel?: string
}): ReactElement {
  const helpContent = help
    ? formatComposerMenuItemHelp(help, { experimental, experimentalLabel })
    : undefined

  return (
    <span className={styles.composerMenuItemBody}>
      <Text className={styles.composerMenuItemBodyLabel}>{label}</Text>
      {helpContent ? <ComposerMenuHelpIcon content={helpContent} /> : null}
    </span>
  )
}
