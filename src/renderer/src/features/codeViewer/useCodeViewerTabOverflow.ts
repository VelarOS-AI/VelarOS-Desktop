import { type RefObject, useEffect, useRef, useState } from 'react'
import { useMemoizedFn } from 'ahooks'

/** 页签条使用主滚动轴；滚轮按行/页计量时换算成像素，触控板保留横向量。 */
function resolveCodeViewerTabWheelDelta(
  event: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode'>,
  width: number
): number {
  const delta = Math.abs(event.deltaX) >= Math.abs(event.deltaY) ? event.deltaX : event.deltaY
  return delta * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? width : 1)
}

/** 只移动页签条，不让选中页签或滚轮把整个工作区带着滚动。 */
export function useCodeViewerTabOverflow(
  activeId: Nullable<string>,
  tabCount: number
): {
  ref: RefObject<Nullable<HTMLDivElement>>
  canScrollLeft: boolean
  canScrollRight: boolean
  scroll: (direction: -1 | 1) => void
} {
  const ref = useRef<Nullable<HTMLDivElement>>(null)
  const [edges, setEdges] = useState({ canScrollLeft: false, canScrollRight: false })
  const update = useMemoizedFn((): void => {
    const element = ref.current
    if (!element) return
    const next = {
      canScrollLeft: element.scrollLeft > 1,
      canScrollRight: element.scrollLeft + element.clientWidth < element.scrollWidth - 1,
    }
    setEdges((old) =>
      old.canScrollLeft === next.canScrollLeft && old.canScrollRight === next.canScrollRight
        ? old
        : next
    )
  })
  const scroll = useMemoizedFn((direction: -1 | 1): void => {
    const element = ref.current
    if (element) element.scrollBy({ left: direction * Math.max(120, element.clientWidth * 0.7) })
  })
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const wheel = (event: WheelEvent): void => {
      if (event.ctrlKey || element.scrollWidth <= element.clientWidth) return
      const delta = resolveCodeViewerTabWheelDelta(event, element.clientWidth)
      if (!delta) return
      event.preventDefault()
      element.scrollLeft += delta
      update()
    }
    const observer = new ResizeObserver(update)
    observer.observe(element)
    element.addEventListener('scroll', update, { passive: true })
    element.addEventListener('wheel', wheel, { passive: false })
    update()
    return () => {
      observer.disconnect()
      element.removeEventListener('scroll', update)
      element.removeEventListener('wheel', wheel)
    }
  }, [tabCount, update])
  useEffect(() => {
    const element = ref.current
    const selected = element?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!element || !selected) return
    const parent = element.getBoundingClientRect()
    const child = selected.getBoundingClientRect()
    if (child.left < parent.left) element.scrollLeft -= parent.left - child.left
    else if (child.right > parent.right) element.scrollLeft += child.right - parent.right
    update()
  }, [activeId, tabCount, update])
  return { ref, ...edges, scroll }
}
