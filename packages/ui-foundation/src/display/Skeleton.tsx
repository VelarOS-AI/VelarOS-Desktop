import React, { memo } from 'react'
import { type VariantProps, cva } from 'class-variance-authority'
import { cn } from '../lib/cn'
const skeletonVariants = cva('velar-skeleton', {
  variants: {
    variant: {
      text: 'velar-skeleton-text',
      textSm: 'velar-skeleton-text-sm',
      textLg: 'velar-skeleton-text-lg',
      circular: 'velar-skeleton-circular',
      rectangular: 'velar-skeleton-rectangular',
      rounded: 'velar-skeleton-rounded',
    },
  },
  defaultVariants: {
    variant: 'text',
  },
})

export interface SkeletonProps extends React.ComponentProps<'div'>, VariantProps<typeof skeletonVariants> {
  /** When set with `height`, bypasses preset text line heights */
  width?: number | string
  height?: number | string
}

export const Skeleton = memo(
  ({
    className,
    variant,
    width,
    height,
    style,
    ...props
  }: SkeletonProps): React.ReactElement => {
    const w = width != null ? (typeof width === 'number' ? `${width}px` : width) : undefined
    const h = height != null ? (typeof height === 'number' ? `${height}px` : height) : undefined

    return (
      <div
        data-slot="skeleton"
        className={cn(skeletonVariants({ variant }), className)}
        style={{
          width: w,
          height: h,
          ...style,
        }}
        {...props}
      />
    )
  }
)

Skeleton.displayName = 'Skeleton'
