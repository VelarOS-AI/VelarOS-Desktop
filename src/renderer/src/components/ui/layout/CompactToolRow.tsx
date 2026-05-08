import React, { memo } from 'react'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/CompactToolRow.module.css'

export interface CompactToolRowProps extends React.HTMLAttributes<HTMLDivElement> {
  icon: React.ReactNode
  label: React.ReactNode
  detail?: React.ReactNode
  detailTitle?: string
  count?: React.ReactNode
  action?: React.ReactNode
  tone?: 'neutral' | 'running' | 'success' | 'warning' | 'error'
}

const cx = StyleUtils.bindCx(styles)

export const CompactToolRow = memo(
  ({
    icon,
    label,
    detail,
    detailTitle,
    count,
    action,
    tone = 'neutral',
    className,
    ...props
  }: CompactToolRowProps): React.ReactElement => (
    <div className={StyleUtils.cx(cx('root', tone), className)} {...props}>
      <span className={styles.icon} aria-hidden="true">
        {icon}
      </span>
      <span className={styles.label}>{label}</span>
      {detail ? (
        <span className={styles.detail} title={detailTitle}>
          {detail}
        </span>
      ) : (
        <span className={styles.detail} aria-hidden="true" />
      )}
      {count ? <span className={styles.count}>{count}</span> : null}
      {action ? (
        <span
          className={styles.actionSlot}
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
