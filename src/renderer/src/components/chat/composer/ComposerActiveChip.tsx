import { XIcon } from '@phosphor-icons/react'
import type { ReactElement, ReactNode } from 'react'

import { IconButton } from '@velaros/ui-foundation/buttons/IconButton'
import { Text } from '@velaros/ui-foundation/display/Text'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

export interface ComposerActiveChipProps {
  /** Defaults to `activePluginChip` */
  className?: string
  chipDataPluginId?: string
  chipDataSkillId?: string
  tone?: 'default' | 'experimental'
  title: string
  label: ReactNode
  icon: ReactNode
  disabled?: boolean
  onRemove?: () => void
  removeAriaLabel?: string
  showRemoveButton?: boolean
}

export function ComposerActiveChip({
  className,
  chipDataPluginId,
  chipDataSkillId,
  tone = 'default',
  title,
  label,
  icon,
  disabled,
  onRemove,
  removeAriaLabel,
  showRemoveButton,
}: ComposerActiveChipProps): ReactElement {
  const canShowRemoveButton = (showRemoveButton ?? !!onRemove) && !!onRemove

  return (
    <div
      className={className ?? styles.activePluginChip}
      data-plugin-id={chipDataPluginId}
      data-skill-id={chipDataSkillId}
      data-tone={tone}
      data-removable={canShowRemoveButton ? 'true' : 'false'}
      title={title}
    >
      <span className={styles.activePluginIcon}>{icon}</span>
      <Text className={styles.activePluginLabel}>{label}</Text>
      {canShowRemoveButton && (
        <IconButton
          size={14}
          className={styles.activePluginRemoveButton}
          title={removeAriaLabel ?? title}
          onClick={onRemove}
          disabled={disabled}
          label={removeAriaLabel ?? title}
        >
          <XIcon size={8} className={styles.activePluginRemove} />
        </IconButton>
      )}
    </div>
  )
}
