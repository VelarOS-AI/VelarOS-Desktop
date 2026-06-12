import { ArchiveBoxIcon, XIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Divider } from '@velaros/ui/primitives/layout/Divider'
import { DeleteOutlineIconButton } from '@velaros/ui/product/buttons/DeleteOutlineIconButton'

import { useI18n } from '@/i18n'

import styles from '@/styles/components/settings/memory/MemoryBatchActionDock.module.css'

export interface MemoryBatchActionDockProps {
  visible: boolean
  count: number
  submitting: boolean
  canArchive: boolean
  onArchive: () => void
  onDelete: () => void
  onClear: () => void
}

export function MemoryBatchActionDock({
  visible,
  count,
  submitting,
  canArchive,
  onArchive,
  onDelete,
  onClear,
}: MemoryBatchActionDockProps): Nullable<ReactElement> {
  const { t } = useI18n()
  const dockDividerStyle = {
    background: 'var(--settings-card-divider-color, rgba(15, 15, 15, 0.08))',
  } as const

  if (!visible || count === 0) return null

  return (
    <aside className={styles.root} aria-label={t('memory.batchDockAriaLabel')}>
      <div className={styles.countBadge} aria-live="polite">
        {t('memory.batchSelectedCount', { count })}
      </div>
      <Divider orientation="vertical" className={styles.toolbarDivider} style={dockDividerStyle} />
      <div className={styles.actionGroup}>
        <IconButton
          label={t('memory.batchArchive')}
          size="icon-sm"
          variant="ghost"
          disabled={submitting || !canArchive}
          onClick={onArchive}
        >
          <ArchiveBoxIcon size={18} />
        </IconButton>
        <DeleteOutlineIconButton
          label={t('memory.batchDelete')}
          disabled={submitting}
          onClick={onDelete}
        />
      </div>
      <Divider orientation="vertical" className={styles.toolbarDivider} style={dockDividerStyle} />
      <IconButton
        label={t('memory.batchClearSelection')}
        size="icon-sm"
        variant="ghost"
        disabled={submitting}
        onClick={onClear}
      >
        <XIcon size={18} />
      </IconButton>
    </aside>
  )
}
