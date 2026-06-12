import { memo, type ReactElement, type ReactNode } from 'react'

import { type ButtonProps } from '@velaros/ui/primitives/buttons/Button'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { type SelectOption } from '@velaros/ui/primitives/forms/Select'
import { Select } from '@velaros/ui/primitives/forms/Select'

import type { MemoryArchiveVisibilityFilter } from '@components/business/memory'
import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/components/business/memory/MemoryOverviewPanel.module.css'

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

export interface MemoryOverviewPanelProps<T extends string = string> {
  query: {
    value: string
    placeholder: string
    onChange: (value: string) => void
  }
  kindFilter?: {
    value: T
    options: Array<SelectOption<T>>
    onChange: (value: T) => void
  }
  archiveVisibility?: {
    value: MemoryArchiveVisibilityFilter
    options: Array<SelectOption<MemoryArchiveVisibilityFilter>>
    onChange: (value: MemoryArchiveVisibilityFilter) => void
  }
  actions: MemoryOverviewAction[]
  feedback?: LooseOptional<MemoryOverviewFeedback>
  className?: string
}

const cx = StyleUtils.bindCx(styles)

function MemoryOverviewPanelImpl<T extends string>({
  query,
  kindFilter,
  archiveVisibility,
  actions,
  feedback,
  className,
}: MemoryOverviewPanelProps<T>): ReactElement {
  return (
    <div data-business-memory-overview-panel className={StyleUtils.cn(cx("root"), className)}>
      <div className={styles.toolbarRow}>
        <div className={styles.filterBar}>
          <Input
            size="sm"
            className={styles.searchInput}
            value={query.value}
            placeholder={query.placeholder}
            onChange={(event) => query.onChange(event.target.value)}
          />
          {kindFilter ? (
            <Select
              size="sm"
              className={styles.filterSelect}
              value={kindFilter.value}
              options={kindFilter.options}
              onChange={kindFilter.onChange}
            />
          ) : null}
          {archiveVisibility ? (
            <Select
              size="sm"
              className={styles.filterSelect}
              value={archiveVisibility.value}
              options={archiveVisibility.options}
              onChange={archiveVisibility.onChange}
            />
          ) : null}
        </div>

        <div className={styles.toolbar}>
          {actions.map((action) => (
            <Button
              key={action.id}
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
    </div>
  )
}

export const MemoryOverviewPanel = memo(MemoryOverviewPanelImpl) as <T extends string>(
  props: MemoryOverviewPanelProps<T>
) => ReactElement
;(MemoryOverviewPanel as { displayName?: string }).displayName = 'MemoryOverviewPanel'
