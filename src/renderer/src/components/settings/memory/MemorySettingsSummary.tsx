import { ArrowClockwiseIcon, DatabaseIcon, PlusIcon } from '@phosphor-icons/react'
import { Checkbox, Input, Select, SettingsCard, Button } from '@/components/ui'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style.utils'
import type {
  MemoryFeedback,
  MemoryFilterKind,
} from './MemorySettings.shared'
import styles from '@/styles/MemorySettingsPanel.module.css'

const cx = StyleUtils.bindCx(styles)

interface SummaryCard {
  label: string
  value: number
}

interface MemorySettingsSummaryProps {
  query: string
  kindFilter: MemoryFilterKind
  includeArchived: boolean
  loading: boolean
  submitting: boolean
  kindOptions: Array<{ value: MemoryFilterKind; label: string }>
  summaryCards: SummaryCard[]
  feedback: MemoryFeedback
  onQueryChange: (value: string) => void
  onKindFilterChange: (value: MemoryFilterKind) => void
  onIncludeArchivedChange: (value: boolean) => void
  onRefresh: () => void
  onReindexBatch: () => void
  onCreate: () => void
}

export function MemorySettingsSummary({
  query,
  kindFilter,
  includeArchived,
  loading,
  submitting,
  kindOptions,
  summaryCards,
  feedback,
  onQueryChange,
  onKindFilterChange,
  onIncludeArchivedChange,
  onRefresh,
  onReindexBatch,
  onCreate,
}: MemorySettingsSummaryProps): React.ReactElement {
  const { t } = useI18n()

  return (
    <SettingsCard className={styles.summaryCard}>
      <div className={styles.toolbarRow}>
        <div className={styles.filterBar}>
          <Input
            size="sm"
            className={styles.searchInput}
            value={query}
            placeholder={t('memory.searchPlaceholder')}
            onChange={(event) => onQueryChange(event.target.value)}
          />
          <Select
            size="sm"
            className={styles.filterSelect}
            value={kindFilter}
            options={kindOptions}
            onChange={onKindFilterChange}
          />
          <label className={styles.checkboxLabel}>
            <Checkbox
              size="sm"
              checked={includeArchived}
              onCheckedChange={onIncludeArchivedChange}
            />
            <span>{t('memory.includeArchived')}</span>
          </label>
        </div>

        <div className={styles.toolbar}>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={loading || submitting}
            onClick={onRefresh}
          >
            <ArrowClockwiseIcon size={14} />
            {t('common.refresh')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={loading || submitting}
            onClick={onReindexBatch}
          >
            <DatabaseIcon size={14} />
            {t('memory.reindexIssuesAction')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={submitting}
            onClick={onCreate}
          >
            <PlusIcon size={14} />
            {t('memory.create')}
          </Button>
        </div>
      </div>

      <div className={styles.metricGrid}>
        {summaryCards.map((card) => (
          <div key={card.label} className={styles.metricCard}>
            <span className={styles.metricLabel}>{card.label}</span>
            <strong className={styles.metricValue}>{card.value}</strong>
          </div>
        ))}
      </div>

      {!!feedback.message && (
        <p
          className={cx(
            'feedback',
            feedback.tone === 'success' && 'feedbackSuccess',
            feedback.tone === 'error' && 'feedbackError',
          )}
        >
          {feedback.message}
        </p>
      )}
    </SettingsCard>
  )
}
