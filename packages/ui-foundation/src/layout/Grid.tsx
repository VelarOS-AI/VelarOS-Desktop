import React, { memo } from 'react'
import { type VariantProps, cva } from 'class-variance-authority'
import { cn } from '../lib/cn'
const gridVariants = cva('velar-grid', {
  variants: {
    gap: {
      none: 'velar-grid-gap-none',
      xs: 'velar-grid-gap-xs',
      sm: 'velar-grid-gap-sm',
      md: 'velar-grid-gap-md',
      lg: 'velar-grid-gap-lg',
      xl: 'velar-grid-gap-xl',
    },
    align: {
      start: 'velar-grid-align-start',
      center: 'velar-grid-align-center',
      end: 'velar-grid-align-end',
      stretch: 'velar-grid-align-stretch',
    },
    justify: {
      start: 'velar-grid-justify-start',
      center: 'velar-grid-justify-center',
      end: 'velar-grid-justify-end',
      between: 'velar-grid-justify-between',
    },
    inline: {
      false: '',
      true: 'velar-grid-inline-grid',
    },
  },
  defaultVariants: {
    gap: 'md',
    align: 'stretch',
    justify: 'start',
    inline: false,
  },
})

export interface GridProps extends React.ComponentProps<'div'>, VariantProps<typeof gridVariants> {
  /** Equal columns when `minChildWidth` is not set. */
  columns?: number
  /** Responsive-friendly `repeat(auto-fill, minmax(...))` when set. */
  minChildWidth?: string
}

export const Grid = memo(
  ({
    className,
    gap,
    align,
    justify,
    inline,
    columns = 2,
    minChildWidth,
    style,
    ...props
  }: GridProps): React.ReactElement => {
    const template = minChildWidth
      ? `repeat(auto-fill, minmax(${minChildWidth}, 1fr))`
      : `repeat(${Math.max(1, columns)}, minmax(0, 1fr))`

    return (
      <div
        data-slot="grid"
        className={cn(gridVariants({ gap, align, justify, inline }), className)}
        style={{
          gridTemplateColumns: template,
          ...style,
        }}
        {...props}
      />
    )
  }
)

Grid.displayName = 'Grid'
