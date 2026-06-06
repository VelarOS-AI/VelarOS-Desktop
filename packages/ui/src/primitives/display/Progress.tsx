import React, { memo } from 'react'
import { cva,type VariantProps } from 'class-variance-authority'

import { cn } from '../../lib/cn'
const progressVariants = cva('', {
  variants: {
    size: {
      sm: 'velar-progress-size-sm',
      md: 'velar-progress-size-md',
    },
    tone: {
      primary: '',
      neutral: 'velar-progress-tone-neutral',
      success: 'velar-progress-tone-success',
      warning: 'velar-progress-tone-warning',
      error: 'velar-progress-tone-error',
    },
  },
  defaultVariants: {
    size: 'md',
    tone: 'primary',
  },
})

export interface ProgressProps extends React.ComponentProps<'div'>, VariantProps<typeof progressVariants> {
  /** 0–100 when not `indeterminate` */
  value?: number
  indeterminate?: boolean
}

export const Progress = memo(
  ({
    className,
    size,
    tone,
    value = 0,
    indeterminate = false,
    ...props
  }: ProgressProps): React.ReactElement => {
    const pct = Math.min(100, Math.max(0, value))
    const resolvedTone = tone ?? 'primary'

    return (
      <div
        data-slot="progress"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={optionalWhen(!indeterminate, pct)}
        aria-label={indeterminate ? 'Loading' : `${Math.round(pct)} percent`}
        className={cn(progressVariants({ size, tone: resolvedTone }), className)}
        {...props}
      >
        <div className={'velar-progress-track'}>
          <div
            className={cn('velar-progress-fill', indeterminate && 'velar-progress-indeterminate')}
            style={optionalWhenLazy(!indeterminate, () => ({ width: `${pct}%` }))}
          />
        </div>
      </div>
    )
  }
)

Progress.displayName = 'Progress'
