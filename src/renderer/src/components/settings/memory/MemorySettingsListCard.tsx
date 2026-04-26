import { MemoryIndexStatuses } from '@shared/constants/storage'
import { Badge, Button, ScrollArea, SettingsCard } from '@/components/ui'
import { useI18n, type MessageKey } from '@/i18n'
import { StyleUtils } from '@/utils/style.utils'
import {
  KIND_KEYS,
  MATCH_KEYS,
  STATUS_KEYS,
  formatDateTime,
  formatScore,
  getStatusBadgeVariant,
  type MemoryListItem,
} from './MemorySettings.shared'
import styles from '@/styles/MemorySettingsPanel.module.css'

const cx = StyleUtils.bindCx(styles)

interface MemorySettingsListCardProps {
  memories: MemoryListItem[]
  selectedId: string | null
  loading: boolean
  emptyStateKey: MessageKey
  onSelect: (id: string) => void
}

export function MemorySettingsListCard({
  memories,
  selectedId,
  loading,
  emptyStateKey,
  onSelect,
}: MemorySettingsListCardProps): React.ReactElement {
  const { locale, t } = useI18n()

  return (
    <SettingsCard className={styles.listCard}>
      <div className={styles.cardHeader}>
        <p className={styles.cardTitle}>{t('memory.listTitle')}</p>
        <span className={styles.cardMeta}>
          {loading ? t('memory.loading') : t('memory.listCount', { count: memories.length })}
        </span>
      </div>

      <ScrollArea className={styles.listScroll}>
        {memories.length ? (
          <div className={styles.memoryList}>
            {memories.map((memory) => (
              <Button
                key={memory.id}
                type="button"
                variant="ghost"
                className={cx('memoryItem', selectedId === memory.id && 'memoryItemActive')}
                onClick={() => onSelect(memory.id)}
              >
                <div className={styles.memoryItemHeader}>
                  <p className={styles.memoryItemTitle}>{memory.title}</p>
                  <div className={styles.memoryItemBadges}>
                    <Badge variant="outline">{t(KIND_KEYS[memory.kind])}</Badge>
                    {memory.indexStatus !== MemoryIndexStatuses.READY && (
                      <Badge variant={getStatusBadgeVariant(memory.indexStatus)}>
                        {t(STATUS_KEYS[memory.indexStatus])}
                      </Badge>
                    )}
                    {memory.archived && (
                      <Badge variant="secondary">{t('memory.archivedBadge')}</Badge>
                    )}
                  </div>
                </div>

                <p className={styles.memoryItemSummary}>
                  {memory.snippet || memory.summary || memory.content}
                </p>

                <div className={styles.memoryItemFooter}>
                  <span>{formatDateTime(locale, memory.updatedAt)}</span>
                  {memory.matchType && (
                    <span>
                      {t(MATCH_KEYS[memory.matchType])}
                      {formatScore(memory.score) ? ` · ${formatScore(memory.score)}` : ''}
                    </span>
                  )}
                </div>
              </Button>
            ))}
          </div>
        ) : (
          <div className={styles.emptyState}>{t(emptyStateKey)}</div>
        )}
      </ScrollArea>
    </SettingsCard>
  )
}
