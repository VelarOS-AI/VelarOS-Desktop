import { Text } from '@velaros/ui/primitives/display/Text'
import { BubbleTooltip } from '@velaros/ui/primitives/overlays/Tooltip'
import { QuestionMarkIcon } from '@phosphor-icons/react'
import type { ReactElement, ReactNode } from 'react'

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
}: {
  label: ReactNode
  help?: string
}): ReactElement {
  return (
    <span className={styles.composerMenuItemBody}>
      <Text className={styles.composerMenuItemBodyLabel}>{label}</Text>
      {help ? <ComposerMenuHelpIcon content={help} /> : null}
    </span>
  )
}
