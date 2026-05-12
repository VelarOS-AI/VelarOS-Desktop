import { memo, type ComponentPropsWithoutRef, type ReactElement } from 'react'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/BusinessSurface.module.css'

export type BusinessSurfaceVariant = 'default' | 'code' | 'danger'

export interface BusinessSurfaceProps extends ComponentPropsWithoutRef<'div'> {
  /** Semantic tone: default block, monospace code scroll, or destructive tint */
  variant?: BusinessSurfaceVariant
  /** Adds comfortable padding; turn off for flush composition */
  padded?: boolean
}

const variantClass: Record<BusinessSurfaceVariant, string> = {
  default: styles.variantDefault,
  code: styles.variantCode,
  danger: styles.variantDanger,
}

/**
 * Borderless read-only / form block: light fill only (Velar settings & dialog pattern).
 * Use inside `SettingsPanelDialog` bodies and inspect panels instead of ad-hoc bordered boxes.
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
      className={StyleUtils.cn(
        styles.surfaceBase,
        variantClass[variant],
        padded && styles.padded,
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  )
})

BusinessSurface.displayName = 'BusinessSurface'
