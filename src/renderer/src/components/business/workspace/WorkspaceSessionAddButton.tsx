import type { ReactElement } from 'react'
import { PlusIcon } from '@phosphor-icons/react'
import { Button, IconButton } from '@/components/ui'
import styles from '@/styles/components/business/workspace/WorkspaceSessionControl.module.css'

interface WorkspaceSessionAddButtonProps {
  disabled?: boolean
  iconOnly?: boolean
  label: string
  className?: string
  onClick: () => void
  onMouseEnter?: () => void
}

export function WorkspaceSessionAddButton({
  disabled = false,
  iconOnly = false,
  label,
  className,
  onClick,
  onMouseEnter,
}: WorkspaceSessionAddButtonProps): ReactElement {
  if (iconOnly) {
    return (
      <IconButton
        label={label}
        size="icon-sm"
        className={`${styles.addButton}${className ? ` ${className}` : ''}`}
        disabled={disabled}
        onMouseEnter={onMouseEnter}
        onClick={onClick}
      >
        <PlusIcon size={12} weight="bold" />
      </IconButton>
    )
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={`${styles.trigger} ${styles.triggerPlain} ${styles.addOnlyTrigger}${className ? ` ${className}` : ''}`}
      disabled={disabled}
      onClick={onClick}
    >
      <PlusIcon size={14} weight="bold" />
      <span className={styles.triggerLabel}>{label}</span>
    </Button>
  )
}
