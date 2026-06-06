import React, { memo } from 'react'
import { cva,type VariantProps } from 'class-variance-authority'

import { cn } from '../../lib/cn'
const panelVariants = cva('velar-panel', {
  variants: {
    variant: {
      default: 'velar-panel-variant-default',
      muted: 'velar-panel-variant-muted',
      strong: 'velar-panel-variant-strong',
      inset: 'velar-panel-variant-inset',
    },
  },
  defaultVariants: {
    variant: 'default',
  },
})

export interface PanelProps
  extends React.ComponentProps<'div'>,
    VariantProps<typeof panelVariants> {}

export const Panel = memo(({
  className,
  variant,
  ...props
}: PanelProps): React.ReactElement => (
  <div
    data-slot="panel"
    className={cn(panelVariants({ variant }), className)}
    {...props}
  />
))

Panel.displayName = 'Panel'
