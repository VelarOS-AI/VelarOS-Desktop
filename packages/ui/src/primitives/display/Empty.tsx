import React, { memo } from 'react'
import { cva,type VariantProps } from 'class-variance-authority'

import { cn } from '../../lib/cn'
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
      {isPresent(image) ? <div className={emptyVariants({ imageSize })}>{image}</div> : null}
      {isPresent(title) ? <div className={'velar-empty-title'}>{title}</div> : null}
      {isPresent(description) ? <div className={'velar-empty-description'}>{description}</div> : null}
      {isPresent(extra) || isPresent(children) ? (
        <div className={'velar-empty-footer'}>
          {extra}
          {children}
        </div>
      ) : null}
    </div>
  )
)

Empty.displayName = 'Empty'
