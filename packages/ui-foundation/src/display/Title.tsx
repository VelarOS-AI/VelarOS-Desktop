import React, { memo } from 'react'
import { Slot } from '@radix-ui/react-slot'
import { type VariantProps, cva } from 'class-variance-authority'
import { cn } from '../lib/cn'
const titleVariants = cva('velar-title', {
  variants: {
    level: {
      1: 'velar-title-level1',
      2: 'velar-title-level2',
      3: 'velar-title-level3',
      4: 'velar-title-level4',
      5: 'velar-title-level5',
    },
  },
  defaultVariants: {
    level: 4,
  },
})

const headingTags = {
  1: 'h1',
  2: 'h2',
  3: 'h3',
  4: 'h4',
  5: 'h5',
} as const

export type TitleLevel = keyof typeof headingTags

export interface TitleProps
  extends Omit<React.ComponentPropsWithoutRef<'h1'>, 'children'>,
    VariantProps<typeof titleVariants> {
  asChild?: boolean
  children?: React.ReactNode
}

export const Title = memo(
  ({ className, level = 4, asChild = false, children, ...props }: TitleProps): React.ReactElement => {
    const safeLevel = level ?? 4

    if (asChild) {
      return (
        <Slot
          data-slot="title"
          className={cn(titleVariants({ level: safeLevel }), className)}
          {...props}
        >
          {children}
        </Slot>
      )
    }

    const H = headingTags[safeLevel]

    return (
      <H data-slot="title" className={cn(titleVariants({ level: safeLevel }), className)} {...props}>
        {children}
      </H>
    )
  }
)

Title.displayName = 'Title'
