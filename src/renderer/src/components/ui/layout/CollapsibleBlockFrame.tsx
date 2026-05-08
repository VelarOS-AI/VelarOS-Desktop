import React, { memo } from 'react'
import { CaretRightIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/CollapsibleBlockFrame.module.css'

export interface CollapsibleBlockFrameProps
  extends Omit<React.ComponentPropsWithoutRef<'section'>, 'title'> {
  open: boolean
  title: React.ReactNode
  meta?: React.ReactNode
  actions?: React.ReactNode
  expandLabel: string
  collapseLabel: string
  titleTooltip?: string
  headerClassName?: string
  contentClassName?: string
  onOpenChange: (open: boolean) => void
}

export const CollapsibleBlockFrame = memo(
  ({
    open,
    title,
    meta,
    actions,
    expandLabel,
    collapseLabel,
    titleTooltip,
    headerClassName,
    contentClassName,
    onOpenChange,
    className,
    children,
    ...props
  }: CollapsibleBlockFrameProps): React.ReactElement => {
    const label = open ? collapseLabel : expandLabel

    return (
      <section
        data-state={open ? 'open' : 'closed'}
        data-has-actions={actions ? 'true' : 'false'}
        className={StyleUtils.cx(styles.root, className)}
        {...props}
      >
        <div className={StyleUtils.cx(styles.header, headerClassName)}>
          <button
            type="button"
            className={styles.headerButton}
            aria-expanded={open}
            aria-label={label}
            title={titleTooltip}
            onClick={() => onOpenChange(!open)}
          >
            <CaretRightIcon size={14} weight="bold" className={styles.caret} />
            <span className={styles.title}>{title}</span>
            {!!meta && <span className={styles.meta}>{meta}</span>}
          </button>
          {!!actions && <div className={styles.actions}>{actions}</div>}
        </div>
        {open ? (
          <div className={StyleUtils.cx(styles.content, contentClassName)}>{children}</div>
        ) : null}
      </section>
    )
  }
)

CollapsibleBlockFrame.displayName = 'CollapsibleBlockFrame'
