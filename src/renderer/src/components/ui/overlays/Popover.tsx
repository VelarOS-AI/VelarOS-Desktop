import {
  cloneElement,
  createContext,
  forwardRef,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react'
import { createPortal } from 'react-dom'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/Popover.module.css'

type PopoverSide = 'top' | 'right' | 'bottom' | 'left'
type PopoverAlign = 'start' | 'center' | 'end'
type PopoverWidthStrategy = 'content' | 'anchor' | 'adaptive'

interface PopoverContextValue {
  anchorElement: HTMLElement | null
  contentElement: HTMLElement | null
  onOpenChange: (open: boolean) => void
  open: boolean
  setAnchorElement: (node: HTMLElement | null) => void
  setContentElement: (node: HTMLElement | null) => void
}

interface PopoverProps {
  children: ReactNode
  onOpenChange: (open: boolean) => void
  open: boolean
}

interface PopoverAnchorProps extends ComponentPropsWithoutRef<'span'> {
  asChild?: boolean
}

interface PopoverContentProps extends Omit<ComponentPropsWithoutRef<'div'>, 'style'> {
  align?: PopoverAlign
  onCloseAutoFocus?: (event: Event) => void
  onInteractOutside?: (event: Event) => void
  side?: PopoverSide
  sideOffset?: number
  style?: CSSProperties
  widthStrategy?: PopoverWidthStrategy
}

const PopoverContext = createContext<PopoverContextValue | null>(null)
const ViewportPadding = 8

function usePopoverContext(componentName: string): PopoverContextValue {
  const context = useContext(PopoverContext)
  if (!context) {
    throw new Error(`${componentName} must be used inside Popover.`)
  }

  return context
}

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

function clamp(value: number, min: number, max: number): number {
  if (max < min) {
    return min
  }

  return Math.min(Math.max(value, min), max)
}

function getElementWindow(element: HTMLElement | null): Window {
  return element?.ownerDocument.defaultView ?? window
}

function isElementNodeForTarget(target: EventTarget | null, element: HTMLElement | null): target is Node {
  const ownerWindow = getElementWindow(element)
  return target instanceof (ownerWindow as Window & { Node: typeof Node }).Node
}

function getPosition(
  anchorElement: HTMLElement,
  contentElement: HTMLElement,
  widthStrategy: PopoverWidthStrategy,
  side: PopoverSide,
  align: PopoverAlign,
  sideOffset: number
): CSSProperties {
  const ownerWindow = getElementWindow(anchorElement)
  const anchorRect = anchorElement.getBoundingClientRect()
  const contentRect = contentElement.getBoundingClientRect()
  const maxAvailableWidth = ownerWindow.innerWidth - ViewportPadding * 2
  const contentWidth =
    widthStrategy === 'anchor'
      ? anchorRect.width
      : widthStrategy === 'adaptive'
        ? clamp(contentRect.width, anchorRect.width, maxAvailableWidth)
        : contentRect.width
  const contentHeight = contentRect.height
  let top = anchorRect.bottom + sideOffset
  let left = anchorRect.left

  if (side === 'top') {
    top = anchorRect.top - contentHeight - sideOffset
  } else if (side === 'left') {
    top = anchorRect.top
    left = anchorRect.left - contentWidth - sideOffset
  } else if (side === 'right') {
    top = anchorRect.top
    left = anchorRect.right + sideOffset
  }

  if (side === 'top' || side === 'bottom') {
    if (align === 'center') {
      left = anchorRect.left + (anchorRect.width - contentWidth) / 2
    } else if (align === 'end') {
      left = anchorRect.right - contentWidth
    }
  } else if (align === 'center') {
    top = anchorRect.top + (anchorRect.height - contentHeight) / 2
  } else if (align === 'end') {
    top = anchorRect.bottom - contentHeight
  }

  return {
    left: clamp(left, ViewportPadding, ownerWindow.innerWidth - contentWidth - ViewportPadding),
    maxWidth: widthStrategy === 'adaptive' ? maxAvailableWidth : undefined,
    minWidth:
      widthStrategy === 'anchor' || widthStrategy === 'adaptive' ? anchorRect.width : undefined,
    position: 'fixed',
    top: clamp(top, ViewportPadding, ownerWindow.innerHeight - contentHeight - ViewportPadding),
    width: widthStrategy === 'anchor' ? anchorRect.width : undefined,
  }
}

export function Popover({ children, onOpenChange, open }: PopoverProps): ReactElement {
  const [anchorElement, setAnchorElement] = useState<HTMLElement | null>(null)
  const [contentElement, setContentElement] = useState<HTMLElement | null>(null)
  const contextValue = useMemo<PopoverContextValue>(
    () => ({
      anchorElement,
      contentElement,
      onOpenChange,
      open,
      setAnchorElement,
      setContentElement,
    }),
    [anchorElement, contentElement, onOpenChange, open]
  )

  return <PopoverContext.Provider value={contextValue}>{children}</PopoverContext.Provider>
}

export const PopoverAnchor = forwardRef<HTMLElement, PopoverAnchorProps>(
  ({ asChild = false, children, ...props }, ref): ReactElement => {
    const { setAnchorElement } = usePopoverContext('PopoverAnchor')
    const composedRef = composeRefs<HTMLElement>(ref, setAnchorElement)

    if (asChild) {
      if (!isValidElement(children)) {
        throw new Error('PopoverAnchor with asChild expects a single React element.')
      }

      return cloneElement(children, {
        ref: composeRefs((children as ReactElement<{ ref?: Ref<HTMLElement> }>).props.ref, composedRef),
      } as Partial<unknown>)
    }

    return (
      <span {...props} ref={composedRef}>
        {children}
      </span>
    )
  }
)

PopoverAnchor.displayName = 'PopoverAnchor'

export const PopoverContent = forwardRef<HTMLDivElement, PopoverContentProps>(
  (
    {
      align = 'start',
      children,
      className,
      onCloseAutoFocus,
      onInteractOutside,
      side = 'bottom',
      sideOffset = 10,
      style,
      widthStrategy,
      ...props
    },
    ref
  ): ReactElement | null => {
    const { anchorElement, contentElement, onOpenChange, open, setContentElement } =
      usePopoverContext('PopoverContent')
    const [positionStyle, setPositionStyle] = useState<CSSProperties>({
      left: 0,
      position: 'fixed',
      top: 0,
      visibility: 'hidden',
    })
    const wasOpenRef = useRef(open)
    const composedRef = composeRefs<HTMLDivElement>(ref, setContentElement)

    const updatePosition = useCallback((): void => {
      if (!anchorElement || !contentElement) {
        return
      }

      setPositionStyle(
        getPosition(
          anchorElement,
          contentElement,
          widthStrategy ?? 'content',
          side,
          align,
          sideOffset
        )
      )
    }, [align, anchorElement, contentElement, side, sideOffset, widthStrategy])

    useLayoutEffect(() => {
      if (!open) {
        return
      }

      updatePosition()
    }, [open, updatePosition])

    useEffect(() => {
      if (!open) {
        return
      }

      const handleUpdate = (): void => updatePosition()
      const ownerWindow = getElementWindow(anchorElement)
      ownerWindow.addEventListener('resize', handleUpdate)
      ownerWindow.addEventListener('scroll', handleUpdate, true)

      return () => {
        ownerWindow.removeEventListener('resize', handleUpdate)
        ownerWindow.removeEventListener('scroll', handleUpdate, true)
      }
    }, [anchorElement, open, updatePosition])

    useEffect(() => {
      if (!open) {
        return
      }

      const handlePointerDown = (event: PointerEvent): void => {
        const target = event.target
        if (
          isElementNodeForTarget(target, anchorElement) &&
          (contentElement?.contains(target) || anchorElement?.contains(target))
        ) {
          return
        }

        onInteractOutside?.(event)
        if (!event.defaultPrevented) {
          onOpenChange(false)
        }
      }

      const handleKeyDown = (event: KeyboardEvent): void => {
        if (event.key === 'Escape') {
          event.preventDefault()
          onOpenChange(false)
        }
      }

      const ownerDocument = anchorElement?.ownerDocument ?? document
      ownerDocument.addEventListener('pointerdown', handlePointerDown, true)
      ownerDocument.addEventListener('keydown', handleKeyDown)

      return () => {
        ownerDocument.removeEventListener('pointerdown', handlePointerDown, true)
        ownerDocument.removeEventListener('keydown', handleKeyDown)
      }
    }, [anchorElement, contentElement, onInteractOutside, onOpenChange, open])

    useEffect(() => {
      if (wasOpenRef.current && !open) {
        const event = new Event('popover-close-auto-focus', { cancelable: true })
        onCloseAutoFocus?.(event)
        if (!event.defaultPrevented) {
          anchorElement?.focus({ preventScroll: true })
        }
      }

      wasOpenRef.current = open
    }, [anchorElement, onCloseAutoFocus, open])

    if (!open) {
      return null
    }

    return createPortal(
      <div
        ref={composedRef}
        data-slot="popover-content"
        className={StyleUtils.cn(styles.content, className)}
        style={{
          ...positionStyle,
          ...style,
        }}
        {...props}
      >
        {children}
      </div>,
      anchorElement?.ownerDocument.body ?? document.body
    )
  }
)

PopoverContent.displayName = 'PopoverContent'
