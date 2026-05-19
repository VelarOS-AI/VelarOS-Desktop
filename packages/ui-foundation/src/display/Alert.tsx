import React, { memo } from 'react'
import {
  CheckCircleIcon,
  InfoIcon,
  WarningCircleIcon,
  XCircleIcon,
  XIcon,
} from '@phosphor-icons/react'
import { cva,type VariantProps } from 'class-variance-authority'

import { cn } from '../lib/cn'
const alertVariants = cva('velar-alert', {
  variants: {
    variant: {
      info: 'velar-alert-variant-info',
      success: 'velar-alert-variant-success',
      warning: 'velar-alert-variant-warning',
      error: 'velar-alert-variant-error',
    },
  },
  defaultVariants: {
    variant: 'info',
  },
})

function DefaultIcon({ variant }: { variant: NonNullable<VariantProps<typeof alertVariants>['variant']> }): React.ReactElement {
  const cls = 'shrink-0'
  const size = 18
  switch (variant) {
    case 'success':
      return <CheckCircleIcon className={cls} size={size} weight="duotone" aria-hidden />
    case 'warning':
      return <WarningCircleIcon className={cls} size={size} weight="duotone" aria-hidden />
    case 'error':
      return <XCircleIcon className={cls} size={size} weight="duotone" aria-hidden />
    default:
      return <InfoIcon className={cls} size={size} weight="duotone" aria-hidden />
  }
}

export interface AlertProps
  extends Omit<React.ComponentProps<'div'>, 'title'>,
    VariantProps<typeof alertVariants> {
  title?: React.ReactNode
  description?: React.ReactNode
  icon?: React.ReactNode
  /** When false, no leading icon is shown unless `icon` is passed */
  showIcon?: boolean
  closable?: boolean
  onClose?: () => void
  closeLabel?: string
}

export const Alert = memo(
  ({
    className,
    variant,
    title,
    description,
    icon,
    showIcon = true,
    closable = false,
    onClose,
    closeLabel = 'Dismiss',
    children,
    ...props
  }: AlertProps): React.ReactElement => {
    const v = variant ?? 'info'
    const leading = icon ?? (showIcon ? <DefaultIcon variant={v} /> : null)
    const hasBody = isPresent(title) || isPresent(description) || isPresent(children)

    return (
      <div
        data-slot="alert"
        role="alert"
        className={cn(alertVariants({ variant }), className)}
        {...props}
      >
        {isPresent(leading) ? <div className={'velar-alert-icon'}>{leading}</div> : null}
        {hasBody ? (
          <div className={'velar-alert-body'}>
            {isPresent(title) ? <div className={'velar-alert-title'}>{title}</div> : null}
            {isPresent(description) ? <div className={'velar-alert-description'}>{description}</div> : null}
            {children}
          </div>
        ) : null}
        {closable && isPresent(onClose) ? (
          <button type="button" className={'velar-alert-close'} aria-label={closeLabel} onClick={onClose}>
            <XIcon size={14} weight="bold" aria-hidden />
          </button>
        ) : null}
      </div>
    )
  }
)

Alert.displayName = 'Alert'
