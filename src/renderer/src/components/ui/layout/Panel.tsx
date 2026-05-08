import React, { memo } from 'react'
import { type VariantProps, cva } from 'class-variance-authority'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/Panel.module.css'

const panelVariants = cva(styles.base, {
  variants: {
    variant: {
      default: styles.variantDefault,
      muted: styles.variantMuted,
      strong: styles.variantStrong,
      inset: styles.variantInset,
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
    className={StyleUtils.cn(panelVariants({ variant }), className)}
    {...props}
  />
))

Panel.displayName = 'Panel'
