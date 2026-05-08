import React, { memo } from 'react'
import { Slot } from '@radix-ui/react-slot'
import { type VariantProps, cva } from 'class-variance-authority'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/Inline.module.css'

const inlineVariants = cva(styles.base, {
  variants: {
    gap: {
      none: styles.gapNone,
      xs: styles.gapXs,
      sm: styles.gapSm,
      md: styles.gapMd,
      lg: styles.gapLg,
    },
    align: {
      start: styles.alignStart,
      center: styles.alignCenter,
      end: styles.alignEnd,
      stretch: styles.alignStretch,
    },
    justify: {
      start: styles.justifyStart,
      center: styles.justifyCenter,
      end: styles.justifyEnd,
      between: styles.justifyBetween,
    },
    wrap: {
      nowrap: styles.wrapNowrap,
      wrap: styles.wrapWrap,
    },
  },
  defaultVariants: {
    gap: 'md',
    align: 'center',
    justify: 'start',
    wrap: 'nowrap',
  },
})

export interface InlineProps
  extends React.ComponentProps<'div'>,
    VariantProps<typeof inlineVariants> {
  asChild?: boolean
}

export const Inline = memo(({
  className,
  gap,
  align,
  justify,
  wrap,
  asChild = false,
  ...props
}: InlineProps): React.ReactElement => {
  const Comp = asChild ? Slot : 'div'

  return (
    <Comp
      data-slot="inline"
      className={StyleUtils.cn(inlineVariants({ gap, align, justify, wrap }), className)}
      {...props}
    />
  )
})

Inline.displayName = 'Inline'
