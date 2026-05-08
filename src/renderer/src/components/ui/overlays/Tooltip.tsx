import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import {
  forwardRef,
  type ComponentPropsWithoutRef,
  type ElementRef,
  type ReactElement,
  type ReactNode,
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
      ...props
    },
    ref
  ): ReactElement => (
    <TooltipPrimitive.Portal>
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
  return (
    <TooltipProvider
      delayDuration={delayDuration}
      disableHoverableContent={disableHoverableContent}
    >
      <Tooltip disableHoverableContent={disableHoverableContent}>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent
          side={side}
          align={align}
          sideOffset={sideOffset}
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
