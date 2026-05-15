import { type CSSProperties, forwardRef, memo, type ReactElement } from 'react'

import { Button, type ButtonProps } from '@velaros/ui-foundation/buttons/Button'

import { cn } from '../lib/cn'

export type IconButtonPresetSize = 'icon' | 'icon-sm' | 'icon-lg'
export type IconButtonCustomSize = number | (string & {})
export type IconButtonSize = IconButtonPresetSize | IconButtonCustomSize
export type IconButtonShape = 'default' | 'round'

const IconButtonPresetSizes = new Set<IconButtonPresetSize>(['icon', 'icon-sm', 'icon-lg'])

function isIconButtonPresetSize(size: IconButtonSize): size is IconButtonPresetSize {
  return typeof size === 'string' && IconButtonPresetSizes.has(size as IconButtonPresetSize)
}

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
    {
      className,
      label,
      shape = 'default',
      size = 'icon',
      title,
      variant = 'ghost',
      style,
      ...props
    },
    ref
  ): ReactElement {
    let nativeTitle: string | undefined
    if (typeof title === 'string') {
      nativeTitle = title
    } else if (title === undefined) {
      nativeTitle = label
    }

    const hasCustomSize = !isIconButtonPresetSize(size)
    const buttonSize: ButtonProps['size'] = hasCustomSize ? 'icon-sm' : size
    const customSizeStyle: CSSProperties | undefined = hasCustomSize
      ? {
          width: size,
          minWidth: size,
          height: size,
          minHeight: size,
        }
      : undefined

    return (
      <Button
        ref={ref}
        variant={variant}
        size={buttonSize}
        title={nativeTitle}
        aria-label={label}
        className={cn(shape === 'round' && 'velar-icon-button-shape-round', className)}
        style={customSizeStyle ? { ...style, ...customSizeStyle } : style}
        {...props}
      />
    )
  })
)

IconButton.displayName = 'IconButton'
