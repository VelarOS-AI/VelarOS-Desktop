import { memo, useEffect, useState, type ReactElement } from 'react'
import { CheckIcon, CopyIcon } from '@phosphor-icons/react'
import useDebounceFn from 'ahooks/lib/useDebounceFn'
import useLockFn from 'ahooks/lib/useLockFn'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/CopyButton.module.css'
import { IconButton, type IconButtonProps } from '@/components/ui/buttons/IconButton'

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
    ...props
  }: CopyButtonProps): ReactElement | null => {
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
        className={StyleUtils.cx(styles.root, copied && styles.copied, className)}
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
