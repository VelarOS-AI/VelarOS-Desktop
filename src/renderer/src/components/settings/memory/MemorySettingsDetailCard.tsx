import {
  ArchiveBoxIcon,
  ArrowClockwiseIcon,
  PencilSimpleIcon,
  TrashIcon,
} from '@phosphor-icons/react'
import { MemoryIndexStatuses } from '@shared/constants/storage'
import type { MemoryRecord } from '@shared/types'
import { Badge, Button, SettingsCard } from '@/components/ui'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style.utils'
import {
  STATUS_KEYS,
  getStatusBadgeVariant,
  type MemoryListItem,
} from './MemorySettings.shared'
import styles from '@/styles/MemorySettingsPanel.module.css'

const cx = StyleUtils.bindCx(styles)

interface MemorySettingsDetailCardProps {
  memory: MemoryListItem | null
  submitting: boolean
  shouldShowDetailBadges: boolean
  onEdit: (memory: MemoryRecord) => void
  onReindex: (memory: MemoryRecord) => void
  onToggleArchive: (memory: MemoryRecord, archived: boolean) => void
  onDelete: (memory: MemoryRecord) => void
}

export function MemorySettingsDetailCard({
  memory,
  submitting,
  shouldShowDetailBadges,
  onEdit,
  onReindex,
  onToggleArchive,
  onDelete,
}: MemorySettingsDetailCardProps): React.ReactElement {
  const { t } = useI18n()

  return (
    <SettingsCard className={styles.detailCard}>
      {memory ? (
        <>
          <div className={styles.detailHeader}>
            <div className={styles.detailHeading}>
              <p className={styles.detailTitle}>{memory.title}</p>
              {shouldShowDetailBadges && (
                <div className={styles.detailBadges}>
                  {memory.indexStatus !== MemoryIndexStatuses.READY && (
                    <Badge variant={getStatusBadgeVariant(memory.indexStatus)}>
                      {t(STATUS_KEYS[memory.indexStatus])}
                    </Badge>
                  )}
                  {memory.archived && (
                    <Badge variant="secondary">{t('memory.archivedBadge')}</Badge>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className={styles.detailActions}>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={submitting}
              onClick={() => onEdit(memory)}
            >
              <PencilSimpleIcon size={14} />
              {t('memory.edit')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={submitting}
              onClick={() => onReindex(memory)}
            >
              <ArrowClockwiseIcon size={14} />
              {t('memory.reindexSingle')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={submitting}
              onClick={() => onToggleArchive(memory, !memory.archived)}
            >
              <ArchiveBoxIcon size={14} />
              {t(memory.archived ? 'memory.restore' : 'memory.archive')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={submitting}
              onClick={() => onDelete(memory)}
            >
              <TrashIcon size={14} />
              {t('memory.delete')}
            </Button>
          </div>

          {memory.summary && (
            <div className={styles.detailSection}>
              <p className={styles.detailLabel}>{t('memory.summary')}</p>
              <div className={styles.detailBox}>{memory.summary}</div>
            </div>
          )}

          {!!memory.snippet && (
            <div className={styles.detailSection}>
              <p className={styles.detailLabel}>{t('memory.snippet')}</p>
              <div className={styles.detailBox}>{memory.snippet}</div>
            </div>
          )}

          <div className={styles.detailSection}>
            <p className={styles.detailLabel}>{t('memory.content')}</p>
            <div className={cx('detailBox', 'contentBox')}>{memory.content}</div>
          </div>

          {!!memory.tags.length && (
            <div className={styles.detailSection}>
              <p className={styles.detailLabel}>{t('memory.tags')}</p>
              <div className={styles.tagWrap}>
                {memory.tags.map((tag) => (
                  <Badge key={tag} variant="outline">
                    {tag}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {!!memory.indexError && (
            <div className={styles.detailSection}>
              <p className={styles.detailLabel}>{t('memory.indexError')}</p>
              <div className={cx('detailBox', 'errorBox')}>{memory.indexError}</div>
            </div>
          )}
        </>
      ) : (
        <div className={styles.emptyState}>{t('memory.selectPrompt')}</div>
      )}
    </SettingsCard>
  )
}
