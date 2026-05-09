import { memo, type ReactElement } from 'react'
import { Button, type ButtonProps } from '@/components/ui/buttons/Button'

type IconButtonSize = 'icon' | 'icon-sm' | 'icon-lg'

export interface IconButtonProps extends Omit<
  ButtonProps,
  'aria-label' | 'size' | 'title' | 'type' | 'variant'
> {
  label: string
  size?: IconButtonSize
  title?: string | null
  variant?: ButtonProps['variant']
}

export const IconButton = memo(
  ({
    label,
    size = 'icon',
    title,
    variant = 'ghost',
    ...props
  }: IconButtonProps): ReactElement => (
    <Button
      type="button"
      variant={variant}
      size={size}
      title={title === null ? undefined : (title ?? label)}
      aria-label={label}
      {...props}
    />
  )
)

IconButton.displayName = 'IconButton'
