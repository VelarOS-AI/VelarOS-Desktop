import React, { memo, useEffect, useRef, useState } from 'react'
import { CaretDownIcon } from '@phosphor-icons/react'
import { type VariantProps, cva } from 'class-variance-authority'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/ui/Disclosure.module.css'

const disclosureVariants = cva(styles.root, {
  variants: {
    tone: {
      neutral: styles.toneNeutral,
      running: styles.toneRunning,
      success: styles.toneSuccess,
      warning: styles.toneWarning,
      error: styles.toneError,
    },
  },
  defaultVariants: {
    tone: 'neutral',
  },
})

export interface DisclosureProps
  extends
    Omit<React.ComponentProps<'details'>, 'title' | 'open'>,
    VariantProps<typeof disclosureVariants> {
  title: React.ReactNode
  meta?: React.ReactNode
  description?: React.ReactNode
  defaultOpen?: boolean
  showDot?: boolean
  showCaret?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  contentMaxHeight?: number | string
}

const DISCLOSURE_ANIMATION_MS = 220

function toCssSize(value: number | string | undefined): string | undefined {
  if (value === undefined) {
    return undefined
  }

  return typeof value === 'number' ? `${value}px` : value
}

export const Disclosure = memo(
  ({
    className,
    tone,
    title,
    meta,
    description,
    defaultOpen = false,
    showDot = true,
    showCaret = true,
    children,
    open,
    onOpenChange,
    contentMaxHeight,
    style,
    ...props
  }: DisclosureProps): React.ReactElement => {
    const isControlled = typeof open === 'boolean'
    const [internalOpen, setInternalOpen] = useState(defaultOpen)
    const expanded = isControlled ? open : internalOpen
    const [isMounted, setIsMounted] = useState(expanded)
    const [isVisible, setIsVisible] = useState(expanded)
    const closeTimerRef = useRef<number | null>(null)
    const frameRef = useRef<number | null>(null)

    useEffect(() => {
      return () => {
        if (closeTimerRef.current !== null) {
          window.clearTimeout(closeTimerRef.current)
        }
        if (frameRef.current !== null) {
          window.cancelAnimationFrame(frameRef.current)
        }
      }
    }, [])

    useEffect(() => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current)
        closeTimerRef.current = null
      }
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current)
        frameRef.current = null
      }

      if (expanded) {
        setIsMounted(true)
        frameRef.current = window.requestAnimationFrame(() => {
          setIsVisible(true)
          frameRef.current = null
        })
        return
      }

      setIsVisible(false)
      closeTimerRef.current = window.setTimeout(() => {
        setIsMounted(false)
        closeTimerRef.current = null
      }, DISCLOSURE_ANIMATION_MS)
    }, [expanded])

    const handleToggle = (): void => {
      const nextOpen = !expanded
      if (!isControlled) {
        setInternalOpen(nextOpen)
      }
      onOpenChange?.(nextOpen)
    }

    const contentMaxHeightValue = toCssSize(contentMaxHeight)
    const rootStyle = contentMaxHeightValue
      ? ({
          ...style,
          '--disclosure-content-max-height': contentMaxHeightValue,
        } as React.CSSProperties)
      : style

    return (
      <details
        data-slot="disclosure"
        data-state={isVisible ? 'open' : 'closed'}
        data-tone={tone ?? 'neutral'}
        className={StyleUtils.cn(disclosureVariants({ tone }), className)}
        open={isMounted}
        style={rootStyle}
        {...props}
      >
        <summary
          className={styles.summary}
          onClick={(event) => {
            event.preventDefault()
            handleToggle()
          }}
        >
          <div className={StyleUtils.cn(styles.summaryMain, !showDot && styles.summaryMainNoDot)}>
            {!!showDot && <span className={styles.dot} />}
            <div className={styles.copy}>
              <div className={styles.titleRow}>
                <div className={styles.title}>{title}</div>
                {!!meta && <div className={styles.meta}>{meta}</div>}
              </div>
              {!!description && <div className={styles.description}>{description}</div>}
            </div>
          </div>
          {showCaret && (
            <span className={styles.caretWrap}>
              <CaretDownIcon size={14} className={styles.caret} />
            </span>
          )}
        </summary>
        <div className={styles.contentShell}>
          <div className={styles.content}>
            <div
              className={StyleUtils.cn(
                styles.contentInner,
                contentMaxHeightValue && styles.contentInnerScrollable
              )}
            >
              {children}
            </div>
          </div>
        </div>
      </details>
    )
  }
)

Disclosure.displayName = 'Disclosure'
