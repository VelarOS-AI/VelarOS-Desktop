import React, { memo } from 'react'

import { cn } from '@velaros/ui-foundation/lib/cn'

export interface CompactToolRowProps extends React.HTMLAttributes<HTMLDivElement> {
  icon: React.ReactNode
  label: React.ReactNode
  detail?: React.ReactNode
  detailTitle?: string
  count?: React.ReactNode
  countTitle?: string
  action?: React.ReactNode
  actionLayout?: 'inline' | 'overlay'
  tone?: 'neutral' | 'running' | 'success' | 'warning' | 'error'
}

const toneClassMap: Record<NonNullable<CompactToolRowProps['tone']>, string> = {
  neutral: 'velar-compact-tool-row-neutral',
  running: 'velar-compact-tool-row-running',
  success: 'velar-compact-tool-row-success',
  warning: 'velar-compact-tool-row-warning',
  error: 'velar-compact-tool-row-error',
}

export const CompactToolRow = memo(
  ({
    icon,
    label,
    detail,
    detailTitle,
    count,
    countTitle,
    action,
    actionLayout = 'inline',
    tone = 'neutral',
    className,
    ...props
  }: CompactToolRowProps): React.ReactElement => (
    <div
      className={cn('velar-compact-tool-row', toneClassMap[tone], className)}
      {...props}
    >
      <span className="velar-compact-tool-row-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="velar-compact-tool-row-label">{label}</span>
      {detail ? (
        <span className="velar-compact-tool-row-detail" title={detailTitle}>
          {detail}
        </span>
      ) : (
        <span className="velar-compact-tool-row-detail" aria-hidden="true" />
      )}
      {count ? (
        <span className="velar-compact-tool-row-count" title={countTitle}>
          {count}
        </span>
      ) : null}
      {action ? (
        <span
          className={cn(
            'velar-compact-tool-row-action-slot',
            actionLayout === 'overlay' && 'velar-compact-tool-row-action-slot-overlay'
          )}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          {action}
        </span>
      ) : null}
    </div>
  )
)

CompactToolRow.displayName = 'CompactToolRow'
