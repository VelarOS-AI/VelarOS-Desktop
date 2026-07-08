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

const cx = StyleUtils.bindCx(styles)

interface SidebarMarqueeTitleProps {
  title: string
  className?: string
  textClassName?: string
  active?: boolean
  disabled?: boolean
  children?: ReactNode
}

interface SidebarMarqueeState {
  overflowing: boolean
  gapDistancePx: number
  loopDistancePx: number
  durationMs: number
}

const MarqueeGapPx = 24
const MarqueeMinDurationMs = 4200
const MarqueeMaxDurationMs = 12000
const MarqueePixelsPerSecond = 48
const EmptyMarqueeState: SidebarMarqueeState = {
  overflowing: false,
  gapDistancePx: 0,
  loopDistancePx: 0,
  durationMs: MarqueeMinDurationMs,
}

function makeSidebarMarqueeState(
  viewportWidth: number,
  textWidth: number,
  disabled: boolean
): SidebarMarqueeState {
  const overflowing = !disabled && textWidth > viewportWidth + 1
  if (!overflowing) return EmptyMarqueeState

  const gapDistancePx = Math.ceil(viewportWidth + MarqueeGapPx)
  const loopDistancePx = Math.ceil(textWidth + gapDistancePx)
  const durationMs = Math.min(
    MarqueeMaxDurationMs,
    Math.max(MarqueeMinDurationMs, Math.round((loopDistancePx / MarqueePixelsPerSecond) * 1000))
  )

  return {
    overflowing: true,
    gapDistancePx,
    loopDistancePx,
    durationMs,
  }
}

function areMarqueeStatesEqual(left: SidebarMarqueeState, right: SidebarMarqueeState): boolean {
  return (
    left.overflowing === right.overflowing &&
    left.gapDistancePx === right.gapDistancePx &&
    left.loopDistancePx === right.loopDistancePx &&
    left.durationMs === right.durationMs
  )
}

export function SidebarMarqueeTitle({
  title,
  className,
  textClassName,
  active = false,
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
      textNode.scrollWidth > viewportNode.clientWidth ? textNode.scrollWidth : textNode.clientWidth,
      disabled
    )
    setMarquee((current) => (areMarqueeStatesEqual(current, next) ? current : next))
  }, [disabled])

  useLayoutEffect(() => {
    syncMarqueeState()
  }, [children, syncMarqueeState, title])

  useEffect(() => {
    const ResizeObserverCtor = globalThis.ResizeObserver
    if (!ResizeObserverCtor) return undefined

    const viewportNode = viewportRef.current
    if (!viewportNode) return undefined

    const observer = new ResizeObserverCtor(syncMarqueeState)
    observer.observe(viewportNode)
    syncMarqueeState()

    return () => {
      observer.disconnect()
    }
  }, [syncMarqueeState])

  const marqueeStyle = marquee.overflowing
    ? ({
        '--sidebar-title-marquee-gap-distance': `${marquee.gapDistancePx}px`,
        '--sidebar-title-marquee-loop-distance': `${marquee.loopDistancePx}px`,
        '--sidebar-title-marquee-duration': `${marquee.durationMs}ms`,
      } as CSSProperties)
    : undefined
  const marqueeActive = marquee.overflowing && active && !disabled

  return (
    <span
      ref={viewportRef}
      data-slot="text"
      className={cx('sidebarMarqueeTitle', className)}
      data-overflowing={marquee.overflowing ? 'true' : undefined}
      data-marquee-active={marqueeActive ? 'true' : undefined}
      title={title}
    >
      <span className={styles.sidebarMarqueeTitleTrack} style={marqueeStyle}>
        <span
          ref={textRef}
          className={cx('sidebarMarqueeTitleText', textClassName)}
        >
          {children ?? title}
        </span>
        {marquee.overflowing ? (
          <>
            <span className={styles.sidebarMarqueeTitleGap} aria-hidden="true" />
            <span
              className={cx('sidebarMarqueeTitleText', textClassName)}
              aria-hidden="true"
            >
              {children ?? title}
            </span>
          </>
        ) : null}
      </span>
    </span>
  )
}
