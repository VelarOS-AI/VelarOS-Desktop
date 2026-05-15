import { type ComponentPropsWithoutRef, memo, type ReactElement } from 'react'

import { cn } from '@velaros/ui-foundation/lib/cn'
export type BusinessSurfaceVariant = 'default' | 'code' | 'danger'

export interface BusinessSurfaceProps extends ComponentPropsWithoutRef<'div'> {
  /** Semantic tone: default block, monospace code scroll, or destructive tint */
  variant?: BusinessSurfaceVariant
  /** Adds comfortable padding; turn off for flush composition */
  padded?: boolean
}

const variantClass: Record<BusinessSurfaceVariant, string> = {
  default: 'velar-business-surface-variant-default',
  code: 'velar-business-surface-variant-code',
  danger: 'velar-business-surface-variant-danger',
}

/**
 * Borderless read-only / form block: light fill only (Velar settings & dialog pattern).
 * Use inside `SettingsPanelDialog` bodies and inspect panels instead of ad-hoc bordered boxes.
 * 无描边业务块：浅底容器，用于设置/检查面板，避免各处手写边框盒子。
 */
export const BusinessSurface = memo(function BusinessSurface({
  variant = 'default',
  padded = true,
  className,
  children,
  ...rest
}: BusinessSurfaceProps): ReactElement {
  return (
    <div
      data-slot="business-surface"
      className={cn(
        'velar-business-surface-surface-base',
        variantClass[variant],
        padded && 'velar-business-surface-padded',
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  )
})

BusinessSurface.displayName = 'BusinessSurface'
