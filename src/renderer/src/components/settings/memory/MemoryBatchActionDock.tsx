import type { ReactElement } from 'react'
import { ArchiveBoxIcon, XIcon } from '@phosphor-icons/react'
import { DeleteOutlineIconButton, IconButton } from '@/components/ui'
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
}: MemoryBatchActionDockProps): ReactElement | null {
  const { t } = useI18n()

  if (!visible || count === 0) {
    return null
  }

  return (
    <aside className={styles.root} aria-label={t('memory.batchDockAriaLabel')}>
      <div className={styles.countBadge} aria-live="polite">
        {t('memory.batchSelectedCount', { count })}
      </div>
      <div className={styles.divider} />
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
      <div className={styles.divider} />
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
