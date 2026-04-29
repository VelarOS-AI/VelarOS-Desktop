import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'

export interface DraggableOverlayPosition {
  x: number
  y: number
}

interface DraggableOverlayDragState {
  pointerId: number
  offsetX: number
  offsetY: number
  bounds: DOMRect
  width: number
  height: number
  position: DraggableOverlayPosition
}

interface UseDraggableOverlayOptions {
  boundaryRef?: RefObject<HTMLElement | null>
  disabled?: boolean
  margin?: number
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max))
}

function getOverlayBoundary(
  element: HTMLElement,
  boundaryRef: RefObject<HTMLElement | null> | undefined
): HTMLElement | null {
  if (boundaryRef?.current) {
    return boundaryRef.current
  }

  return element.offsetParent instanceof HTMLElement ? element.offsetParent : null
}

function applyOverlayPositionStyle(
  element: HTMLElement,
  position: DraggableOverlayPosition
): void {
  element.style.left = `${position.x}px`
  element.style.top = `${position.y}px`
  element.style.bottom = 'auto'
  element.style.translate = 'none'
  element.style.transform = 'none'
}

export function useDraggableOverlay<TElement extends HTMLElement = HTMLElement>(
  options: UseDraggableOverlayOptions = {}
) {
  const { boundaryRef, disabled = false, margin = 8 } = options
  const elementRef = useRef<TElement | null>(null)
  const dragStateRef = useRef<DraggableOverlayDragState | null>(null)
  const [position, setPosition] = useState<DraggableOverlayPosition | null>(null)

  const clampPosition = useCallback(
    (
      nextPosition: DraggableOverlayPosition,
      bounds: DOMRect,
      width: number,
      height: number
    ): DraggableOverlayPosition => {
      const maxX = Math.max(margin, bounds.width - width - margin)
      const maxY = Math.max(margin, bounds.height - height - margin)

      return {
        x: clampNumber(nextPosition.x, margin, maxX),
        y: clampNumber(nextPosition.y, margin, maxY),
      }
    },
    [margin]
  )

  const clampToCurrentBounds = useCallback(
    (nextPosition: DraggableOverlayPosition): DraggableOverlayPosition => {
      const element = elementRef.current
      const boundary = element ? getOverlayBoundary(element, boundaryRef) : null
      if (!element || !boundary) {
        return nextPosition
      }

      const bounds = boundary.getBoundingClientRect()
      const rect = element.getBoundingClientRect()

      return clampPosition(nextPosition, bounds, rect.width, rect.height)
    },
    [boundaryRef, clampPosition]
  )

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>): void => {
      if (disabled || event.button !== 0) {
        return
      }

      const element = elementRef.current
      const boundary = element ? getOverlayBoundary(element, boundaryRef) : null
      if (!element || !boundary) {
        return
      }

      const rect = element.getBoundingClientRect()
      const bounds = boundary.getBoundingClientRect()
      const currentPosition = clampPosition(
        {
          x: rect.left - bounds.left,
          y: rect.top - bounds.top,
        },
        bounds,
        rect.width,
        rect.height
      )

      applyOverlayPositionStyle(element, currentPosition)
      setPosition(currentPosition)

      dragStateRef.current = {
        pointerId: event.pointerId,
        offsetX: event.clientX - bounds.left - currentPosition.x,
        offsetY: event.clientY - bounds.top - currentPosition.y,
        bounds,
        width: rect.width,
        height: rect.height,
        position: currentPosition,
      }

      event.currentTarget.setPointerCapture(event.pointerId)
      event.preventDefault()
    },
    [boundaryRef, clampPosition, disabled]
  )

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>): void => {
      const dragState = dragStateRef.current
      if (!dragState || dragState.pointerId !== event.pointerId) {
        return
      }

      const nextPosition = clampPosition(
        {
          x: event.clientX - dragState.bounds.left - dragState.offsetX,
          y: event.clientY - dragState.bounds.top - dragState.offsetY,
        },
        dragState.bounds,
        dragState.width,
        dragState.height
      )

      dragState.position = nextPosition
      if (elementRef.current) {
        applyOverlayPositionStyle(elementRef.current, nextPosition)
      }
      event.preventDefault()
    },
    [clampPosition]
  )

  const handlePointerEnd = useCallback((event: ReactPointerEvent<HTMLElement>): void => {
    const dragState = dragStateRef.current
    if (!dragState || dragState.pointerId !== event.pointerId) {
      return
    }

    dragStateRef.current = null
    setPosition(dragState.position)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }, [])

  useEffect(() => {
    if (!position) {
      return undefined
    }

    const handleResize = (): void => {
      setPosition((currentPosition) =>
        currentPosition ? clampToCurrentBounds(currentPosition) : currentPosition
      )
    }

    window.addEventListener('resize', handleResize)
    return () => {
      window.removeEventListener('resize', handleResize)
    }
  }, [clampToCurrentBounds, position])

  const style = useMemo<CSSProperties | undefined>(() => {
    if (!position) {
      return undefined
    }

    return {
      left: position.x,
      top: position.y,
      bottom: 'auto',
      translate: 'none',
      transform: 'none',
    }
  }, [position])

  const handleProps = useMemo(
    () => ({
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerEnd,
      onPointerCancel: handlePointerEnd,
      onLostPointerCapture: handlePointerEnd,
    }),
    [handlePointerDown, handlePointerEnd, handlePointerMove]
  )

  return {
    elementRef,
    handleProps,
    position,
    resetPosition: () => setPosition(null),
    setPosition,
    style,
  }
}
