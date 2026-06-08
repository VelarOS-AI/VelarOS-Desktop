import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { BubbleTooltip } from '@velaros/ui/primitives/overlays/Tooltip'
import { LightningIcon } from '@phosphor-icons/react'
import { memo, type ReactElement } from 'react'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

export interface ComposerPureChatToggleProps {
  disabled: boolean
  active: boolean
  label: string
  hint: string
  onToggle: () => void
}

function ComposerPureChatToggleInner({
  disabled,
  active,
  label,
  hint,
  onToggle,
}: ComposerPureChatToggleProps): ReactElement {
  return (
    <BubbleTooltip content={hint} ariaLabel={hint} side="top" align="center" sideOffset={8}>
      <IconButton
        label={label}
        size="icon"
        disabled={disabled}
        aria-pressed={active}
        onClick={onToggle}
        className={styles.pureChatToggleButton}
      >
        <LightningIcon size={14} weight={active ? 'fill' : 'bold'} />
      </IconButton>
    </BubbleTooltip>
  )
}

export const ComposerPureChatToggle = memo(ComposerPureChatToggleInner)
ComposerPureChatToggle.displayName = 'ComposerPureChatToggle'
