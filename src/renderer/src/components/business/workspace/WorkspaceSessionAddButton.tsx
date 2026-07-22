import { PlusIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import {
  getTopBarControlActionButtonClassName,
  getTopBarControlMainButtonClassName,
} from '@velaros/ui/product/layout/TopBarControlFrame'

import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/components/business/workspace/WorkspaceSessionControl.module.css'

const cx = StyleUtils.bindCx(styles)

interface WorkspaceSessionAddButtonProps {
  disabled?: boolean
  iconOnly?: boolean
  label: string
  onClick: () => void
  onMouseEnter?: () => void
}

export function WorkspaceSessionAddButton({
  disabled = false,
  iconOnly = false,
  label,
  onClick,
  onMouseEnter,
}: WorkspaceSessionAddButtonProps): ReactElement {
  if (iconOnly)
    return (
      <IconButton
        label={label}
        size="icon-sm"
        className={getTopBarControlActionButtonClassName(cx('addButton'))}
        disabled={disabled}
        onMouseEnter={onMouseEnter}
        onClick={onClick}
      >
        <PlusIcon size={12} weight="bold" />
      </IconButton>
    )

  return (
    <Button
      variant="ghost"
      size="sm"
      className={getTopBarControlMainButtonClassName(
        cx('trigger', 'triggerPlain', 'addOnlyTrigger')
      )}
      disabled={disabled}
      onClick={onClick}
    >
      <PlusIcon size={14} weight="bold" />
      <span className={styles.triggerLabel}>{label}</span>
    </Button>
  )
}
