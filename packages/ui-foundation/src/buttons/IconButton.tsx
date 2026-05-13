import { forwardRef, memo, type ReactElement } from 'react'
import { Button, type ButtonProps } from '@velaros/ui-foundation/buttons/Button'
import { cn } from '../lib/cn'

export type IconButtonSize = 'icon' | 'icon-sm' | 'icon-lg'
export type IconButtonShape = 'default' | 'round'

export interface IconButtonProps extends Omit<
  ButtonProps,
  'aria-label' | 'size' | 'title' | 'variant'
> {
  label: string
  shape?: IconButtonShape
  size?: IconButtonSize
  title?: string | null
  variant?: ButtonProps['variant']
}

export const IconButton = memo(
  forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
    { className, label, shape = 'default', size = 'icon', title, variant = 'ghost', ...props },
    ref
  ): ReactElement {
    let nativeTitle: string | undefined
    if (typeof title === 'string') {
      nativeTitle = title
    } else if (title === undefined) {
      nativeTitle = label
    }

    return (
      <Button
        ref={ref}
        variant={variant}
        size={size}
        title={nativeTitle}
        aria-label={label}
        className={cn(shape === 'round' && 'velar-icon-button-shape-round', className)}
        {...props}
      />
    )
  })
)

IconButton.displayName = 'IconButton'
