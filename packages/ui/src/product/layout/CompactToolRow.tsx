import React, { memo, useEffect, useRef, useState } from 'react'

import { cn } from '@velaros/ui/lib/cn'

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

function useDetailOverflow(
  detailRef: React.RefObject<Nullable<HTMLSpanElement>>,
  detail: React.ReactNode,
  fullDetail: string | undefined
): boolean {
  const [detailOverflowing, setDetailOverflowing] = useState(false)

  useEffect(() => {
    const detailNode = detailRef.current
    if (!detailNode || !fullDetail) {
      setDetailOverflowing(false)
      return undefined
    }

    const measureOverflow = (): void => {
      setDetailOverflowing(detailNode.scrollWidth > detailNode.clientWidth)
    }

    measureOverflow()

    const win = globalThis.window
    const parentNode = detailNode.parentElement
    if (!win?.ResizeObserver) {
      win?.addEventListener('resize', measureOverflow)
      return () => win?.removeEventListener('resize', measureOverflow)
    }

    const observer = new win.ResizeObserver(measureOverflow)
    observer.observe(detailNode)
    if (parentNode) observer.observe(parentNode)
    win.addEventListener('resize', measureOverflow)

    return () => {
      observer.disconnect()
      win.removeEventListener('resize', measureOverflow)
    }
  }, [detail, detailRef, fullDetail])

  return detailOverflowing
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
  }: CompactToolRowProps): React.ReactElement => {
    const detailRef = useRef<HTMLSpanElement>(null)
    const fullDetail = detailTitle?.trim()
    const detailOverflowing = useDetailOverflow(detailRef, detail, fullDetail)

    return (
      <div
        className={cn('velar-compact-tool-row', toneClassMap[tone], className)}
        data-overflowing={detailOverflowing || undefined}
        {...props}
      >
        <span className="velar-compact-tool-row-icon" aria-hidden="true">
          {icon}
        </span>
        <span className="velar-compact-tool-row-label">{label}</span>
        {detail ? (
          <span
            ref={detailRef}
            className="velar-compact-tool-row-detail"
            aria-label={fullDetail}
          >
            {detail}
          </span>
        ) : (
          <span ref={detailRef} className="velar-compact-tool-row-detail" aria-hidden="true" />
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
        {detailOverflowing && fullDetail ? (
          <span className="velar-compact-tool-row-detail-bubble" aria-hidden="true">
            {fullDetail}
          </span>
        ) : null}
      </div>
    )
  }
)

CompactToolRow.displayName = 'CompactToolRow'
