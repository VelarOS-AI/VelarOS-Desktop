import {
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/components/shell/Sidebar.module.css'

interface SidebarMarqueeTitleProps {
  title: string
  className?: string
  textClassName?: string
  disabled?: boolean
  children?: ReactNode
}

interface SidebarMarqueeState {
  overflowing: boolean
  exitDistancePx: number
  enterDistancePx: number
  durationMs: number
}

const MarqueeGapPx = 24
const MarqueeMinDurationMs = 4200
const MarqueeMaxDurationMs = 12000
const MarqueePixelsPerSecond = 48
const EmptyMarqueeState: SidebarMarqueeState = {
  overflowing: false,
  exitDistancePx: 0,
  enterDistancePx: 0,
  durationMs: MarqueeMinDurationMs,
}

function makeSidebarMarqueeState(
  viewportWidth: number,
  textWidth: number,
  disabled: boolean
): SidebarMarqueeState {
  const overflowing = !disabled && textWidth > viewportWidth + 1
  if (!overflowing) return EmptyMarqueeState

  const exitDistancePx = Math.ceil(textWidth + MarqueeGapPx)
  const enterDistancePx = Math.ceil(viewportWidth + MarqueeGapPx)
  const durationMs = Math.min(
    MarqueeMaxDurationMs,
    Math.max(
      MarqueeMinDurationMs,
      Math.round(((exitDistancePx + enterDistancePx) / MarqueePixelsPerSecond) * 1000)
    )
  )

  return {
    overflowing: true,
    exitDistancePx,
    enterDistancePx,
    durationMs,
  }
}

function areMarqueeStatesEqual(left: SidebarMarqueeState, right: SidebarMarqueeState): boolean {
  return (
    left.overflowing === right.overflowing &&
    left.exitDistancePx === right.exitDistancePx &&
    left.enterDistancePx === right.enterDistancePx &&
    left.durationMs === right.durationMs
  )
}

export function SidebarMarqueeTitle({
  title,
  className,
  textClassName,
  disabled = false,
  children,
}: SidebarMarqueeTitleProps): ReactElement {
  const viewportRef = useRef<HTMLSpanElement>(null)
  const textRef = useRef<HTMLSpanElement>(null)
  const [marquee, setMarquee] = useState<SidebarMarqueeState>(EmptyMarqueeState)

  const syncMarqueeState = useCallback((): void => {
    const viewportNode = viewportRef.current
    const textNode = textRef.current
    if (!viewportNode || !textNode) return

    const next = makeSidebarMarqueeState(
      viewportNode.clientWidth,
      textNode.scrollWidth > viewportNode.clientWidth
        ? textNode.scrollWidth
        : textNode.clientWidth,
      disabled
    )
    setMarquee((current) => (areMarqueeStatesEqual(current, next) ? current : next))
  }, [disabled])

  useLayoutEffect(() => {
    syncMarqueeState()
  }, [children, syncMarqueeState, title])

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return undefined

    const viewportNode = viewportRef.current
    const textNode = textRef.current
    if (!viewportNode || !textNode) return undefined

    const observer = new ResizeObserver(syncMarqueeState)
    observer.observe(viewportNode)
    observer.observe(textNode)
    syncMarqueeState()

    return () => {
      observer.disconnect()
    }
  }, [syncMarqueeState])

  const marqueeStyle = marquee.overflowing
    ? ({
        '--sidebar-title-marquee-exit-distance': `${marquee.exitDistancePx}px`,
        '--sidebar-title-marquee-enter-distance': `${marquee.enterDistancePx}px`,
        '--sidebar-title-marquee-duration': `${marquee.durationMs}ms`,
      } as CSSProperties)
    : undefined

  return (
    <span
      ref={viewportRef}
      data-slot="text"
      className={StyleUtils.cx(styles.sidebarMarqueeTitle, className)}
      data-overflowing={marquee.overflowing ? 'true' : undefined}
      title={title}
    >
      <span
        ref={textRef}
        className={StyleUtils.cx(styles.sidebarMarqueeTitleText, textClassName)}
        style={marqueeStyle}
      >
        {children ?? title}
      </span>
    </span>
  )
}
