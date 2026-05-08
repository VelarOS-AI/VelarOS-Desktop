import * as SeparatorPrimitive from '@radix-ui/react-separator'
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef, type ReactElement } from 'react'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/Separator.module.css'

export const Separator = forwardRef<
  ElementRef<typeof SeparatorPrimitive.Root>,
  ComponentPropsWithoutRef<typeof SeparatorPrimitive.Root>
>(({ className, decorative = true, orientation = 'horizontal', ...props }, ref): ReactElement => (
  <SeparatorPrimitive.Root
    ref={ref}
    decorative={decorative}
    orientation={orientation}
    data-slot="separator"
    className={StyleUtils.cn(styles.base, styles[orientation], className)}
    {...props}
  />
))

Separator.displayName = SeparatorPrimitive.Root.displayName
