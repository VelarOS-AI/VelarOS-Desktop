import { useState, type ReactElement, type ReactNode } from 'react'
import { ArchiveBoxIcon, DotsThreeVerticalIcon, TrashIcon } from '@phosphor-icons/react'

import type { MemoryRecord } from '@velaros/core/types'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { AnchoredPopover } from '@velaros/ui/primitives/overlays/AnchoredPopover'
import { BubbleTooltip } from '@velaros/ui/primitives/overlays/Tooltip'

import { useI18n } from '@/i18n'

import styles from '@/styles/features/memory/MemoryGraph.module.css'

export interface MemoryGraphMemoryActions {
  submitting?: boolean
  onToggleArchive: (memory: MemoryRecord) => void
  onDelete: (memory: MemoryRecord) => void
}

interface MemoryGraphDetailLightActionsProps {
  memory: MemoryRecord
  actions: MemoryGraphMemoryActions
}

interface DetailActionIconItemProps {
  label: string
  disabled?: boolean
  danger?: boolean
  onClick: () => void
  icon: ReactNode
}

function DetailActionIconItem({
  label,
  disabled,
  danger,
  onClick,
  icon,
}: DetailActionIconItemProps): ReactElement {
  return (
    <BubbleTooltip
      content={label}
      ariaLabel={label}
      side="right"
      align="center"
      sideOffset={8}
      delayDuration={80}
    >
      <span className={styles.detailActionMenuItemWrap}>
        <IconButton
          label={label}
          size={22}
          variant="ghost"
          disabled={disabled}
          className={`${styles.detailActionMenuIcon}${danger ? ` ${styles.detailActionMenuIconDanger}` : ''}`}
          onClick={onClick}
        >
          {icon}
        </IconButton>
      </span>
    </BubbleTooltip>
  )
}

export function MemoryGraphDetailLightActions({
  memory,
  actions,
}: MemoryGraphDetailLightActionsProps): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const disabled = !!actions.submitting

  const closeMenu = (): void => setOpen(false)
  const archiveLabel = t(memory.archived ? 'memory.restore' : 'memory.archive')
  const deleteLabel = t('memory.delete')

  return (
    <AnchoredPopover
      open={open}
      onOpenChange={setOpen}
      side="left"
      align="end"
      sideOffset={4}
      widthStrategy="content"
      className={styles.detailActionPopover}
      anchor={({ getAnchorProps }) => (
        <IconButton
          {...getAnchorProps<HTMLButtonElement>()}
          label={t('memoryPage.graphDetailActions')}
          size="icon-sm"
          variant="ghost"
          className={styles.detailMenuTrigger}
          disabled={!!actions.submitting}
        >
          <DotsThreeVerticalIcon size={16} weight="bold" />
        </IconButton>
      )}
    >
      <div className={styles.detailActionMenu} onClick={(event) => event.stopPropagation()}>
        <DetailActionIconItem
          label={archiveLabel}
          disabled={disabled}
          icon={<ArchiveBoxIcon size={13} weight="bold" />}
          onClick={() => {
            closeMenu()
            actions.onToggleArchive(memory)
          }}
        />
        <DetailActionIconItem
          label={deleteLabel}
          disabled={disabled}
          danger
          icon={<TrashIcon size={13} weight="bold" />}
          onClick={() => {
            closeMenu()
            actions.onDelete(memory)
          }}
        />
      </div>
    </AnchoredPopover>
  )
}
