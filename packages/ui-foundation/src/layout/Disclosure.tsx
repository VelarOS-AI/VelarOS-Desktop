import React, { memo, useEffect, useRef, useState } from 'react'
import { CaretDownIcon } from '@phosphor-icons/react'
import { cva,type VariantProps } from 'class-variance-authority'

import { cn } from '../lib/cn'
import { useDisclosurePresence } from '../lib/useDisclosurePresence'
import { useIntersectionObserver } from '../lib/useIntersectionObserver'
const disclosureVariants = cva('velar-disclosure', {
  variants: {
    tone: {
      neutral: 'velar-disclosure-tone-neutral',
      running: 'velar-disclosure-tone-running',
      success: 'velar-disclosure-tone-success',
      warning: 'velar-disclosure-tone-warning',
      error: 'velar-disclosure-tone-error',
    },
    /** `muted` matches settings-style panels: no border, soft gray fill. */
    surface: {
      card: '',
      muted: 'velar-disclosure-surface-muted',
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
className={cn(disclosureVariants({ tone, surface }), className)}
        open={isMounted}
        style={rootStyle}
        {...props}
      >
        <summary
          className={cn('velar-disclosure-summary', disabled && 'velar-disclosure-summary-disabled')}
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
          <div className={cn('velar-disclosure-summary-main', !showDot && 'velar-disclosure-summary-main-no-dot')}>
            {!!showDot && <span className={'velar-disclosure-dot'} />}
            <div className={'velar-disclosure-copy'}>
              <div className={'velar-disclosure-title-row'}>
                <div className={'velar-disclosure-title'}>{title}</div>
                {!!meta && <div className={'velar-disclosure-meta'}>{meta}</div>}
              </div>
              {!!description && <div className={'velar-disclosure-description'}>{description}</div>}
            </div>
          </div>
          {showCaret && (
            <span className={'velar-disclosure-caret-wrap'}>
              <CaretDownIcon size={14} className={'velar-disclosure-caret'} />
            </span>
          )}
        </summary>
        {isMounted && (
          <div className={'velar-disclosure-content-shell'}>
            <div className={'velar-disclosure-content'}>
              {shouldRenderContent ? (
                <div
                  ref={contentInnerRef}
                  className={cn(
                    'velar-disclosure-content-inner',
                    contentMaxHeightValue && 'velar-disclosure-content-inner-scrollable'
                  )}
                >
                  {children}
                </div>
              ) : (
                <div
                  className={'velar-disclosure-content-placeholder'}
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
