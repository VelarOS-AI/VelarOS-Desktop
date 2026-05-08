import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import {
  cloneElement,
  forwardRef,
  isValidElement,
  useCallback,
  useMemo,
  useState,
  type ComponentPropsWithoutRef,
  type ElementRef,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/Tooltip.module.css'

const TooltipProvider = TooltipPrimitive.Provider
const Tooltip = TooltipPrimitive.Root
const TooltipTrigger = TooltipPrimitive.Trigger

export interface TooltipContentProps
  extends ComponentPropsWithoutRef<typeof TooltipPrimitive.Content> {
  arrowClassName?: string
  arrowWidth?: number
  arrowHeight?: number
  hideArrow?: boolean
  portalContainer?: HTMLElement | null
}

export const TooltipContent = forwardRef<
  ElementRef<typeof TooltipPrimitive.Content>,
  TooltipContentProps
>(
  (
    {
      className,
      sideOffset = 8,
      children,
      arrowClassName,
      arrowWidth = 10,
      arrowHeight = 6,
      hideArrow = false,
      portalContainer,
      ...props
    },
    ref
  ): ReactElement => (
    <TooltipPrimitive.Portal container={portalContainer ?? undefined}>
      <TooltipPrimitive.Content
        ref={ref}
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={StyleUtils.cn(styles.content, className)}
        {...props}
      >
        {children}
        {!hideArrow && (
          <TooltipPrimitive.Arrow
            className={StyleUtils.cn(styles.arrow, arrowClassName)}
            width={arrowWidth}
            height={arrowHeight}
          />
        )}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
)

TooltipContent.displayName = TooltipPrimitive.Content.displayName

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (!ref) {
    return
  }

  if (typeof ref === 'function') {
    ref(value)
    return
  }

  ;(ref as { current: T | null }).current = value
}

function composeRefs<T>(...refs: Array<Ref<T> | undefined>): (node: T | null) => void {
  return (node) => {
    refs.forEach((ref) => assignRef(ref, node))
  }
}

type TooltipTriggerRefProp = {
  ref?: Ref<HTMLElement>
}

export interface BubbleTooltipProps {
  children: ReactElement
  content: ReactNode
  ariaLabel?: string
  delayDuration?: number
  disableHoverableContent?: boolean
  side?: TooltipContentProps['side']
  align?: TooltipContentProps['align']
  sideOffset?: number
  contentClassName?: string
  arrowClassName?: string
  arrowWidth?: number
  arrowHeight?: number
}

export function BubbleTooltip({
  children,
  content,
  ariaLabel,
  delayDuration = 120,
  disableHoverableContent = true,
  side = 'top',
  align = 'center',
  sideOffset = 8,
  contentClassName,
  arrowClassName,
  arrowWidth = 10,
  arrowHeight = 6,
}: BubbleTooltipProps): ReactElement {
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null)
  const handleTriggerRef = useCallback((node: HTMLElement | null): void => {
    if (!node) {
      return
    }

    const nextContainer = node.ownerDocument.body
    setPortalContainer((currentContainer) =>
      currentContainer === nextContainer ? currentContainer : nextContainer
    )
  }, [])
  const childRef = isValidElement<TooltipTriggerRefProp>(children)
    ? children.props.ref
    : undefined
  const composedTriggerRef = useMemo(
    () => composeRefs(childRef, handleTriggerRef),
    [childRef, handleTriggerRef]
  )
  const trigger = isValidElement<TooltipTriggerRefProp>(children)
    ? cloneElement(children, {
        ref: composedTriggerRef,
      })
    : children

  return (
    <TooltipProvider
      delayDuration={delayDuration}
      disableHoverableContent={disableHoverableContent}
    >
      <Tooltip disableHoverableContent={disableHoverableContent}>
        <TooltipTrigger asChild>{trigger}</TooltipTrigger>
        <TooltipContent
          side={side}
          align={align}
          sideOffset={sideOffset}
          portalContainer={portalContainer}
          className={StyleUtils.cn(styles.bubble, contentClassName)}
          arrowClassName={StyleUtils.cn(styles.bubbleArrow, arrowClassName)}
          arrowWidth={arrowWidth}
          arrowHeight={arrowHeight}
          aria-label={ariaLabel}
        >
          {content}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

export {
  Tooltip,
  TooltipProvider,
  TooltipTrigger,
}
