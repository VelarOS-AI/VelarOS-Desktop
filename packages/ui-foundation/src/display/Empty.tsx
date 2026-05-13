import React, { memo } from 'react'
import { type VariantProps, cva } from 'class-variance-authority'
import { cn } from '../lib/cn'
const emptyVariants = cva('velar-empty-image', {
  variants: {
    imageSize: {
      sm: 'velar-empty-image-sm',
      md: 'velar-empty-image-md',
      lg: 'velar-empty-image-lg',
    },
  },
  defaultVariants: {
    imageSize: 'md',
  },
})

export interface EmptyProps
  extends Omit<React.ComponentProps<'div'>, 'title'>,
    VariantProps<typeof emptyVariants> {
  image?: React.ReactNode
  title?: React.ReactNode
  description?: React.ReactNode
  /** antd-style action row */
  extra?: React.ReactNode
}

export const Empty = memo(
  ({
    className,
    imageSize,
    image,
    title,
    description,
    extra,
    children,
    ...props
  }: EmptyProps): React.ReactElement => (
    <div data-slot="empty" className={cn('velar-empty', className)} {...props}>
      {image != null ? <div className={emptyVariants({ imageSize })}>{image}</div> : null}
      {title != null ? <div className={'velar-empty-title'}>{title}</div> : null}
      {description != null ? <div className={'velar-empty-description'}>{description}</div> : null}
      {extra != null || children != null ? (
        <div className={'velar-empty-footer'}>
          {extra}
          {children}
        </div>
      ) : null}
    </div>
  )
)

Empty.displayName = 'Empty'
