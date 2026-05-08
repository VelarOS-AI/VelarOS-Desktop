import React, { memo } from 'react'
import type { DisclosureProps } from '@/components/ui/layout/Disclosure'
import { Disclosure } from '@/components/ui/layout/Disclosure'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/ToolDisclosureCard.module.css'

type ToolDisclosureTone = 'neutral' | 'running' | 'success' | 'warning' | 'error'
const DEFAULT_TOOL_DISCLOSURE_CONTENT_MAX_HEIGHT = 420

interface ToolDisclosureCardProps extends Pick<
  DisclosureProps,
  | 'children'
  | 'className'
  | 'defaultOpen'
  | 'open'
  | 'onOpenChange'
  | 'contentMaxHeight'
  | 'lazyContent'
  | 'lazyRootMargin'
  | 'showCaret'
  | 'disabled'
> {
  statusTone?: ToolDisclosureTone
  statusIcon?: React.ReactNode
  leadingIcon?: React.ReactNode
  title: React.ReactNode
  meta?: React.ReactNode
  subtitle?: React.ReactNode
}

export const ToolDisclosureCard = memo(
  ({
    className,
    statusTone = 'neutral',
    statusIcon,
    leadingIcon,
    title,
    meta,
    subtitle,
    children,
    defaultOpen = false,
    open,
    onOpenChange,
    contentMaxHeight = DEFAULT_TOOL_DISCLOSURE_CONTENT_MAX_HEIGHT,
    lazyContent = true,
    lazyRootMargin,
    showCaret,
    disabled,
  }: ToolDisclosureCardProps): React.ReactElement => {
    return (
      <Disclosure
        className={StyleUtils.cn(styles.root, className)}
        tone={statusTone}
        defaultOpen={defaultOpen}
        open={open}
        onOpenChange={onOpenChange}
        contentMaxHeight={contentMaxHeight}
        lazyContent={lazyContent}
        lazyRootMargin={lazyRootMargin}
        showDot={false}
        showCaret={showCaret}
        disabled={disabled}
        title={
          <div className={styles.headerLayout}>
            <div className={styles.headerMain}>
              <div className={styles.titleRow}>
                {!!statusIcon && (
                  <span
                    className={StyleUtils.cx(
                      styles.statusIcon,
                      statusTone === 'running' && styles.statusIconRunning,
                      statusTone === 'success' && styles.statusIconSuccess,
                      statusTone === 'warning' && styles.statusIconWarning,
                      statusTone === 'error' && styles.statusIconError
                    )}
                  >
                    {statusIcon}
                  </span>
                )}
                {!!leadingIcon && <span className={styles.leadingIcon}>{leadingIcon}</span>}
                <div className={styles.titleLabel}>{title}</div>
                {!!meta && <div className={styles.meta}>{meta}</div>}
              </div>
              {!!subtitle && <div className={styles.subtitle}>{subtitle}</div>}
            </div>
          </div>
        }
        description={undefined}
      >
        {children}
      </Disclosure>
    )
  }
)

ToolDisclosureCard.displayName = 'ToolDisclosureCard'
