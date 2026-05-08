import React, { memo } from 'react'
import { Slot } from '@radix-ui/react-slot'
import { type VariantProps, cva } from 'class-variance-authority'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/Stack.module.css'

const stackVariants = cva(styles.base, {
  variants: {
    gap: {
      none: styles.gapNone,
      xs: styles.gapXs,
      sm: styles.gapSm,
      md: styles.gapMd,
      lg: styles.gapLg,
      xl: styles.gapXl,
    },
    align: {
      start: styles.alignStart,
      center: styles.alignCenter,
      end: styles.alignEnd,
      stretch: styles.alignStretch,
    },
  },
  defaultVariants: {
    gap: 'md',
    align: 'stretch',
  },
})

export interface StackProps
  extends React.ComponentProps<'div'>,
    VariantProps<typeof stackVariants> {
  asChild?: boolean
}

export const Stack = memo(({
  className,
  gap,
  align,
  asChild = false,
  ...props
}: StackProps): React.ReactElement => {
  const Comp = asChild ? Slot : 'div'

  return (
    <Comp
      data-slot="stack"
      className={StyleUtils.cn(stackVariants({ gap, align }), className)}
      {...props}
    />
  )
})

Stack.displayName = 'Stack'
