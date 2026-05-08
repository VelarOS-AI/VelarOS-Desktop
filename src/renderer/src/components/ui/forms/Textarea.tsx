import React, { forwardRef, memo } from 'react'
import { type VariantProps, cva } from 'class-variance-authority'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/Textarea.module.css'

const textareaVariants = cva(styles.base, {
  variants: {
    variant: {
      default: styles.variantDefault,
      ghost: styles.variantGhost,
      bare: styles.variantBare,
    },
    size: {
      default: styles.sizeDefault,
      sm: styles.sizeSm,
    },
  },
  defaultVariants: {
    variant: 'default',
    size: 'default',
  },
})

export interface TextareaProps
  extends React.ComponentProps<'textarea'>,
    VariantProps<typeof textareaVariants> {}

const TextareaInner = forwardRef<HTMLTextAreaElement, TextareaProps>(({
  className,
  variant,
  size,
  ...props
}, ref): React.ReactElement => (
  <textarea
    ref={ref}
    data-slot="textarea"
    className={StyleUtils.cn(textareaVariants({ variant, size }), className)}
    {...props}
  />
))

TextareaInner.displayName = 'TextareaInner'

export const Textarea = memo(TextareaInner)

Textarea.displayName = 'Textarea'
