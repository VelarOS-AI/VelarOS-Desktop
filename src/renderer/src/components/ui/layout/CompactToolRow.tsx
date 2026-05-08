import React, { memo } from 'react'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/CompactToolRow.module.css'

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

const cx = StyleUtils.bindCx(styles)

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
      {count ? (
        <span className={styles.count} title={countTitle}>
          {count}
        </span>
      ) : null}
      {action ? (
        <span
          className={cx('actionSlot', actionLayout === 'overlay' && 'actionSlotOverlay')}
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
