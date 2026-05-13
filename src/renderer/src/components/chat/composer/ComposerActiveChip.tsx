import type { ReactElement, ReactNode } from 'react'
import { XIcon } from '@phosphor-icons/react'
import { IconButton, Text } from '@velaros/ui-foundation'
import styles from '@/styles/components/chat/composer/ChatInput.module.css'

export interface ComposerActiveChipProps {
  /** Defaults to `activePluginChip` */
  className?: string
  chipDataPluginId?: string
  chipDataSkillId?: string
  title: string
  label: ReactNode
  icon: ReactNode
  disabled?: boolean
  onRemove: () => void
  removeAriaLabel?: string
}

export function ComposerActiveChip({
  className,
  chipDataPluginId,
  chipDataSkillId,
  title,
  label,
  icon,
  disabled,
  onRemove,
  removeAriaLabel,
}: ComposerActiveChipProps): ReactElement {
  return (
    <div
      className={className ?? styles.activePluginChip}
      data-plugin-id={chipDataPluginId}
      data-skill-id={chipDataSkillId}
      title={title}
    >
      <span className={styles.activePluginIcon}>{icon}</span>
      <Text className={styles.activePluginLabel}>{label}</Text>
      <IconButton
        size="icon-sm"
        className={styles.activePluginRemoveButton}
        title={removeAriaLabel ?? title}
        onClick={onRemove}
        disabled={disabled}
        label={removeAriaLabel ?? title}
      >
        <XIcon size={10} className={styles.activePluginRemove} />
      </IconButton>
    </div>
  )
}
