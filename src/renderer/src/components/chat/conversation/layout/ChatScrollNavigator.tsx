import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { memo, type ReactElement, type RefObject, useCallback, useEffect, useState } from 'react'
import {
  ArrowLineDownIcon,
  ArrowLineUpIcon,
  CaretDownIcon,
  CaretUpIcon,
} from '@phosphor-icons/react'

import { useEventListener } from '@hooks/generic'
import { useRafSchedule } from '@hooks/ui/useRafSchedule'
import { useI18n } from '@/i18n'

import {
  findNextSectionTop,
  findPreviousSectionTop,
  type SectionMetric,
} from '@utils/dom/scrollBehavior.utils'

import styles from '@/styles/components/chat/conversation/layout/ChatScrollNavigator.module.css'

const SCROLL_EDGE_THRESHOLD = 8
const SECTION_SNAP_THRESHOLD = 12
const SECTION_LANDING_RAISE = 24

interface ChatScrollNavigatorProps {
  scrollRef: RefObject<Nullable<HTMLDivElement>>
}

interface ScrollNavigatorState {
  visible: boolean
  isAtTop: boolean
  isAtBottom: boolean
  hasPreviousSection: boolean
  hasNextSection: boolean
}

const EMPTY_NAVIGATOR_STATE: ScrollNavigatorState = {
  visible: false,
  isAtTop: true,
  isAtBottom: true,
  hasPreviousSection: false,
  hasNextSection: false,
}

function getAnchorTop(scrollTop: number): number {
  return scrollTop + SECTION_LANDING_RAISE
}

function collectSectionMetrics(scrollEl: HTMLDivElement): SectionMetric[] {
  const containerRect = scrollEl.getBoundingClientRect()
  const metrics: SectionMetric[] = []
  const nodes = scrollEl.querySelectorAll<HTMLElement>('[data-message-id][data-message-role="user"]')

  for (const node of nodes) {
    if (!node.dataset.messageId || node.offsetHeight <= 0) continue

    metrics.push({
      top: node.getBoundingClientRect().top - containerRect.top + scrollEl.scrollTop,
    })
  }

  return metrics
}

function measureNavigatorState(scrollEl: HTMLDivElement): ScrollNavigatorState {
  const canScroll = scrollEl.scrollHeight - scrollEl.clientHeight > SCROLL_EDGE_THRESHOLD
  const isAtTop = scrollEl.scrollTop <= SCROLL_EDGE_THRESHOLD
  const isAtBottom =
    scrollEl.scrollTop + scrollEl.clientHeight >= scrollEl.scrollHeight - SCROLL_EDGE_THRESHOLD

  if (!canScroll) return EMPTY_NAVIGATOR_STATE

  const metrics = collectSectionMetrics(scrollEl)
  const anchorTop = getAnchorTop(scrollEl.scrollTop)
  const previousSectionTop = findPreviousSectionTop(metrics, anchorTop, SECTION_SNAP_THRESHOLD)
  const nextSectionTop = findNextSectionTop(metrics, anchorTop, SECTION_SNAP_THRESHOLD)

  return {
    visible: canScroll,
    isAtTop,
    isAtBottom,
    hasPreviousSection: isNumber(previousSectionTop),
    hasNextSection: isNumber(nextSectionTop),
  }
}

function isSameNavigatorState(prev: ScrollNavigatorState, next: ScrollNavigatorState): boolean {
  return (
    prev.visible === next.visible &&
    prev.isAtTop === next.isAtTop &&
    prev.isAtBottom === next.isAtBottom &&
    prev.hasPreviousSection === next.hasPreviousSection &&
    prev.hasNextSection === next.hasNextSection
  )
}

function ChatScrollNavigatorInner({ scrollRef }: ChatScrollNavigatorProps): Nullable<ReactElement> {
  const { t } = useI18n()
  const [navState, setNavState] = useState<ScrollNavigatorState>(EMPTY_NAVIGATOR_STATE)

  const refreshState = useCallback((): void => {
    const scrollEl = scrollRef.current
    if (!scrollEl) {
      setNavState((prev) =>
        isSameNavigatorState(prev, EMPTY_NAVIGATOR_STATE) ? prev : EMPTY_NAVIGATOR_STATE
      )
      return
    }

    const nextState = measureNavigatorState(scrollEl)
    setNavState((prev) => (isSameNavigatorState(prev, nextState) ? prev : nextState))
  }, [scrollRef])

  const scheduleRefresh = useRafSchedule(refreshState)

  useEventListener('resize', scheduleRefresh)
  useEventListener('scroll', scheduleRefresh, { target: scrollRef, passive: true })

  useEffect(() => {
    const scrollEl = scrollRef.current
    if (!scrollEl) return

    scheduleRefresh()

    const contentEl = scrollEl.firstElementChild
    const resizeObserver = new ResizeObserver(scheduleRefresh)
    resizeObserver.observe(scrollEl)
    if (contentEl) {
      resizeObserver.observe(contentEl)
    }

    return () => {
      resizeObserver.disconnect()
    }
  }, [refreshState, scrollRef, scheduleRefresh])

  const scrollToTop = useCallback((): void => {
    const scrollEl = scrollRef.current
    if (!scrollEl) return

    scrollEl.scrollTo({ top: 0, behavior: 'smooth' })
  }, [scrollRef])

  const scrollToBottom = useCallback((): void => {
    const scrollEl = scrollRef.current
    if (!scrollEl) return

    scrollEl.scrollTo({
      top: scrollEl.scrollHeight - scrollEl.clientHeight,
      behavior: 'smooth',
    })
  }, [scrollRef])

  const jumpSection = useCallback(
    (direction: 'previous' | 'next'): void => {
      const scrollEl = scrollRef.current
      if (!scrollEl) return

      const metrics = collectSectionMetrics(scrollEl)
      if (metrics.isEmpty) return

      if (direction === 'next' && scrollEl.scrollTop <= SCROLL_EDGE_THRESHOLD) {
        const secondMetric = metrics.at(1) ?? metrics[0]
        if (secondMetric) {
          const maxScrollTop = Math.max(scrollEl.scrollHeight - scrollEl.clientHeight, 0)
          scrollEl.scrollTo({
            top: Math.min(Math.max(secondMetric.top - SECTION_LANDING_RAISE, 0), maxScrollTop),
            behavior: 'smooth',
          })
        }
        return
      }

      const anchorTop = getAnchorTop(scrollEl.scrollTop)
      const targetTop =
        direction === 'previous'
          ? findPreviousSectionTop(metrics, anchorTop, SECTION_SNAP_THRESHOLD)
          : findNextSectionTop(metrics, anchorTop, SECTION_SNAP_THRESHOLD)

      if (!isNumber(targetTop)) return

      const maxScrollTop = Math.max(scrollEl.scrollHeight - scrollEl.clientHeight, 0)
      scrollEl.scrollTo({
        top: Math.min(Math.max(targetTop - SECTION_LANDING_RAISE, 0), maxScrollTop),
        behavior: 'smooth',
      })
    },
    [scrollRef]
  )

  if (!navState.visible) return null

  return (
    <div className={styles.root}>
      <div className={styles.rail}>
        <IconButton
          label={t('chat.scrollToTop')}
          title={null}
          size="icon"
          shape="round"
          className={styles.button}
          onClick={scrollToTop}
          disabled={navState.isAtTop}
        >
          <ArrowLineUpIcon size={16} weight="bold" />
        </IconButton>

        <IconButton
          label={t('chat.scrollToPreviousSection')}
          title={null}
          size="icon"
          shape="round"
          className={styles.button}
          onClick={() => {
            jumpSection('previous')
          }}
          disabled={!navState.hasPreviousSection}
        >
          <CaretUpIcon size={16} weight="bold" />
        </IconButton>

        <IconButton
          label={t('chat.scrollToNextSection')}
          title={null}
          size="icon"
          shape="round"
          className={styles.button}
          onClick={() => {
            jumpSection('next')
          }}
          disabled={!navState.hasNextSection}
        >
          <CaretDownIcon size={16} weight="bold" />
        </IconButton>

        <IconButton
          label={t('chat.scrollToBottom')}
          title={null}
          size="icon"
          shape="round"
          className={styles.button}
          onClick={scrollToBottom}
          disabled={navState.isAtBottom}
        >
          <ArrowLineDownIcon size={16} weight="bold" />
        </IconButton>
      </div>
    </div>
  )
}

export const ChatScrollNavigator = memo(ChatScrollNavigatorInner)

ChatScrollNavigator.displayName = 'ChatScrollNavigator'
