import React, { forwardRef, memo } from 'react'
import { type VariantProps, cva } from 'class-variance-authority'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/ScrollArea.module.css'

const scrollAreaVariants = cva(styles.base, {
  variants: {
    axis: {
      y: styles.axisY,
      x: styles.axisX,
      both: styles.axisBoth,
    },
  },
  defaultVariants: {
    axis: 'y',
  },
})

export interface ScrollAreaProps
  extends React.ComponentProps<'div'>,
    VariantProps<typeof scrollAreaVariants> {}

const ScrollAreaInner = forwardRef<HTMLDivElement, ScrollAreaProps>(({
  className,
  axis,
  ...props
}, ref): React.ReactElement => (
  <div
    ref={ref}
    data-slot="scroll-area"
    className={StyleUtils.cn(scrollAreaVariants({ axis }), className)}
    {...props}
  />
))

ScrollAreaInner.displayName = 'ScrollAreaInner'

export const ScrollArea = memo(ScrollAreaInner)

ScrollArea.displayName = 'ScrollArea'
