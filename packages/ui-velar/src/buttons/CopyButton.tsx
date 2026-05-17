import { memo, type ReactElement,useEffect, useState } from 'react'
import { CheckIcon, CopyIcon } from '@phosphor-icons/react'
import { useDebounceFn, useLockFn } from 'ahooks'

import { IconButton, type IconButtonProps } from '@velaros/ui-foundation/buttons/IconButton'
import { cn } from '@velaros/ui-foundation/lib/cn'

export interface CopyButtonProps extends Omit<
  IconButtonProps,
  'children' | 'label' | 'onClick' | 'title'
> {
  value: string
  label: string
  copiedLabel?: string
  iconSize?: number
}

export const CopyButton = memo(
  ({
    value,
    label,
    copiedLabel = 'Copied',
    iconSize = 14,
    className,
    variant = 'ghost',
    size = 'icon-sm',
    shape = 'round',
    ...props
  }: CopyButtonProps): Nullable<ReactElement> => {
    const [copied, setCopied] = useState(false)
    const { run: scheduleResetCopied, cancel: cancelResetCopied } = useDebounceFn(
      () => {
        setCopied(false)
      },
      { wait: 1600 }
    )

    useEffect(
      () => () => {
        cancelResetCopied()
      },
      [cancelResetCopied]
    )

    const handleCopy = useLockFn(async (): Promise<void> => {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      scheduleResetCopied()
    })

    if (!value) {
      return null
    }

    const buttonLabel = copied ? copiedLabel : label

    return (
      <IconButton
        label={buttonLabel}
        variant={variant}
        size={size}
        shape={shape}
        className={cn('velar-copy-button', copied && 'velar-copy-button-copied', className)}
        onClick={() => {
          void handleCopy()
        }}
        {...props}
      >
        {copied ? <CheckIcon size={iconSize} weight="bold" /> : <CopyIcon size={iconSize} />}
      </IconButton>
    )
  }
)

CopyButton.displayName = 'CopyButton'
