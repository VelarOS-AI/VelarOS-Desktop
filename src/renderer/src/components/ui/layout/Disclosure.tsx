import React, { memo, useEffect, useRef, useState } from 'react'
import { CaretDownIcon } from '@phosphor-icons/react'
import { type VariantProps, cva } from 'class-variance-authority'
import { useDisclosurePresence } from '@/hooks/ui/useDisclosurePresence'
import { useIntersectionObserver } from '@/hooks/ui/useIntersectionObserver'
import { StyleUtils } from '@/utils/style/style.utils'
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
    /** `muted` matches settings-style panels: no border, soft gray fill. */
    surface: {
      card: '',
      muted: styles.surfaceMuted,
    },
  },
  defaultVariants: {
    tone: 'neutral',
    surface: 'card',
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
  disabled?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  contentMaxHeight?: number | string
  lazyContent?: boolean
  lazyRootMargin?: string
}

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
    surface,
    title,
    meta,
    description,
    defaultOpen = false,
    showDot = true,
    showCaret = true,
    disabled = false,
    children,
    open,
    onOpenChange,
    contentMaxHeight,
    lazyContent = false,
    lazyRootMargin = '720px 0px',
    style,
    ...props
  }: DisclosureProps): React.ReactElement => {
    const { ref: rootRef, isIntersecting } = useIntersectionObserver<HTMLDetailsElement>({
      rootMargin: lazyRootMargin,
      initialIsIntersecting: !lazyContent,
    })
    const isControlled = typeof open === 'boolean'
    const [internalOpen, setInternalOpen] = useState(defaultOpen)
    const expanded = isControlled ? open : internalOpen
    const { mounted: isMounted, visible: isVisible } = useDisclosurePresence(expanded)
    const [contentHeight, setContentHeight] = useState(0)
    const contentInnerRef = useRef<HTMLDivElement | null>(null)
    const shouldRenderContent = isMounted && (!lazyContent || isIntersecting)

    useEffect(() => {
      if (!lazyContent || !shouldRenderContent) {
        return undefined
      }

      const content = contentInnerRef.current
      if (!content) {
        return undefined
      }

      const updateContentHeight = (): void => {
        setContentHeight(content.offsetHeight)
      }

      updateContentHeight()

      if (typeof window === 'undefined' || !window.ResizeObserver) {
        return undefined
      }

      const observer = new ResizeObserver(updateContentHeight)
      observer.observe(content)

      return () => observer.disconnect()
    }, [lazyContent, shouldRenderContent, children])

    const handleToggle = (): void => {
      if (disabled) {
        return
      }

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
        ref={rootRef}
        data-slot="disclosure"
        data-state={isVisible ? 'open' : 'closed'}
        data-tone={tone ?? 'neutral'}
        className={StyleUtils.cn(disclosureVariants({ tone, surface }), className)}
        open={isMounted}
        style={rootStyle}
        {...props}
      >
        <summary
          className={StyleUtils.cn(styles.summary, disabled && styles.summaryDisabled)}
          aria-disabled={disabled || undefined}
          tabIndex={disabled ? -1 : undefined}
          onClick={(event) => {
            event.preventDefault()
            if (disabled) {
              return
            }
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
        {isMounted && (
          <div className={styles.contentShell}>
            <div className={styles.content}>
              {shouldRenderContent ? (
                <div
                  ref={contentInnerRef}
                  className={StyleUtils.cn(
                    styles.contentInner,
                    contentMaxHeightValue && styles.contentInnerScrollable
                  )}
                >
                  {children}
                </div>
              ) : (
                <div
                  className={styles.contentPlaceholder}
                  style={contentHeight > 0 ? { height: contentHeight } : undefined}
                />
              )}
            </div>
          </div>
        )}
      </details>
    )
  }
)

Disclosure.displayName = 'Disclosure'
