import { memo, type ReactElement, type ReactNode } from 'react'
import {
  Button,
  Checkbox,
  Input,
  Select,
  SettingsCard,
  Switch,
  type ButtonProps,
  type SelectOption,
} from '@/components/ui'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/components/business/memory/MemoryOverviewPanel.module.css'

export interface MemoryOverviewMetric {
  id: string
  label: ReactNode
  value: ReactNode
}

export interface MemoryOverviewAction {
  id: string
  label: ReactNode
  icon?: ReactNode
  disabled?: boolean
  variant?: ButtonProps['variant']
  onClick: () => void
}

export interface MemoryOverviewFeedback {
  tone: 'default' | 'success' | 'error'
  message: ReactNode
}

export interface MemoryOverviewPolicyControl {
  checked: boolean
  label: ReactNode
  description: ReactNode
  disabled?: boolean
  onChange: (value: boolean) => void
}

export interface MemoryOverviewPanelProps<T extends string = string> {
  query: {
    value: string
    placeholder: string
    onChange: (value: string) => void
  }
  kindFilter: {
    value: T
    options: SelectOption<T>[]
    onChange: (value: T) => void
  }
  includeArchived: {
    checked: boolean
    label: ReactNode
    onChange: (value: boolean) => void
  }
  actions: MemoryOverviewAction[]
  metrics: MemoryOverviewMetric[]
  autoMemory?: MemoryOverviewPolicyControl
  feedback?: MemoryOverviewFeedback | null
  className?: string
}

const cx = StyleUtils.bindCx(styles)

function MemoryOverviewPanelImpl<T extends string>({
  query,
  kindFilter,
  includeArchived,
  actions,
  metrics,
  autoMemory,
  feedback,
  className,
}: MemoryOverviewPanelProps<T>): ReactElement {
  return (
    <SettingsCard
      data-business-memory-overview-panel
      className={StyleUtils.cx(styles.root, className)}
    >
      <div className={styles.toolbarRow}>
        <div className={styles.filterBar}>
          <Input
            size="sm"
            className={styles.searchInput}
            value={query.value}
            placeholder={query.placeholder}
            onChange={(event) => query.onChange(event.target.value)}
          />
          <Select
            size="sm"
            className={styles.filterSelect}
            value={kindFilter.value}
            options={kindFilter.options}
            onChange={kindFilter.onChange}
          />
          <label className={styles.checkboxLabel}>
            <Checkbox
              size="sm"
              checked={includeArchived.checked}
              onCheckedChange={includeArchived.onChange}
            />
            <span>{includeArchived.label}</span>
          </label>
        </div>

        <div className={styles.toolbar}>
          {actions.map((action) => (
            <Button
              key={action.id}
              type="button"
              size="sm"
              variant={action.variant ?? 'secondary'}
              disabled={action.disabled}
              onClick={action.onClick}
            >
              {action.icon}
              {action.label}
            </Button>
          ))}
        </div>
      </div>

      {autoMemory && (
        <div className={styles.policyRow}>
          <div className={styles.policyCopy}>
            <span className={styles.policyLabel}>{autoMemory.label}</span>
            <span className={styles.policyDescription}>{autoMemory.description}</span>
          </div>
          <Switch
            size="sm"
            checked={autoMemory.checked}
            disabled={autoMemory.disabled}
            onCheckedChange={autoMemory.onChange}
          />
        </div>
      )}

      <div className={styles.metricGrid}>
        {metrics.map((metric) => (
          <div key={metric.id} className={styles.metricCard}>
            <span className={styles.metricLabel}>{metric.label}</span>
            <strong className={styles.metricValue}>{metric.value}</strong>
          </div>
        ))}
      </div>

      {!!feedback?.message && (
        <p
          className={cx(
            'feedback',
            feedback.tone === 'success' && 'feedbackSuccess',
            feedback.tone === 'error' && 'feedbackError'
          )}
        >
          {feedback.message}
        </p>
      )}
    </SettingsCard>
  )
}

export const MemoryOverviewPanel = memo(MemoryOverviewPanelImpl) as <T extends string>(
  props: MemoryOverviewPanelProps<T>
) => ReactElement
;(MemoryOverviewPanel as { displayName?: string }).displayName = 'MemoryOverviewPanel'
