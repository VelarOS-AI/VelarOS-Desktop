import { memo, type ReactElement, type ReactNode } from 'react'

import { Inline } from '@velaros/ui/primitives/layout/Inline'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

export interface ChatInputActionRowProps {
  leading: ReactNode
  trailing: ReactNode
}

function ChatInputActionRowInner({ leading, trailing }: ChatInputActionRowProps): ReactElement {
  return (
    <Inline className={styles.toolbar} justify="between">
      {leading}
      {trailing}
    </Inline>
  )
}

export const ChatInputActionRow = memo(ChatInputActionRowInner)
ChatInputActionRow.displayName = 'ChatInputActionRow'
