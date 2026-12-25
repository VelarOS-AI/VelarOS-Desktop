import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  useEffect,
  useRef,
  useState,
} from 'react'

import type { DebugModuleId } from '@/hooks/debug/debugPanelStore'
import { useI18n } from '@/i18n/core/I18nContext'

import styles from '@/styles/components/debug/panel/DebugPanelShell.module.css'

const DRAG_SCROLL_THRESHOLD_PX = 5

export interface DebugPanelTabDefinition {
  id: DebugModuleId
  label: string
  badgeCount?: number
}

interface DebugPanelTabBarProps {
  tabs: DebugPanelTabDefinition[]
  activeTab: DebugModuleId
  onTabChange: (tabId: DebugModuleId) => void
}

interface TabDrag {
  target: Element
  pointerId: number
  startX: number
  startScrollLeft: number
  isDragging: boolean
}

export function DebugPanelTabBar({
  tabs,
  activeTab,
  onTabChange,
}: DebugPanelTabBarProps): ReactElement {
  const { t } = useI18n()
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const [isDragScrolling, setIsDragScrolling] = useState(false)
  const dragRef = useRef<Nullable<TabDrag>>(null)
  const draggedClickRef = useRef<Nullable<number>>(null)

  useEffect(() => {
    const container = scrollContainerRef.current
    if (!container) return

    const activeTabEl = container.querySelector<HTMLElement>('[data-active="true"]')
    activeTabEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })
  }, [activeTab])

  useEffect(() => {
    const container = scrollContainerRef.current
    if (!container) return

    const handleWheel = (event: WheelEvent): void => {
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
      if (delta === 0) return

      if (container.scrollWidth <= container.clientWidth) return
      event.preventDefault()
      container.scrollLeft += delta
    }

    container.addEventListener('wheel', handleWheel, { passive: false })
    return () => {
      container.removeEventListener('wheel', handleWheel)
      const drag = dragRef.current
      dragRef.current = null
      draggedClickRef.current = null
      if (drag?.target.hasPointerCapture(drag.pointerId))
        drag.target.releasePointerCapture(drag.pointerId)
    }
  }, [])

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>): void {
    if (event.pointerType !== 'mouse' || event.button !== 0 || dragRef.current) return
    draggedClickRef.current = null
    // 捕获原始命中元素，让未拖动的手势仍产生正常的标签按钮点击。
    const target = event.target as Element
    target.setPointerCapture(event.pointerId)
    dragRef.current = {
      target,
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: event.currentTarget.scrollLeft,
      isDragging: false,
    }
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>): void {
    const drag = dragRef.current
    if (drag?.pointerId !== event.pointerId) return
    const deltaX = event.clientX - drag.startX
    if (!drag.isDragging && Math.abs(deltaX) >= DRAG_SCROLL_THRESHOLD_PX) {
      drag.isDragging = true
      setIsDragScrolling(true)
    }
    if (!drag.isDragging) return
    event.preventDefault()
    event.currentTarget.scrollLeft = drag.startScrollLeft - deltaX
  }

  function endDrag(event: ReactPointerEvent<HTMLDivElement>, suppressClick: boolean): void {
    const drag = dragRef.current
    if (drag?.pointerId !== event.pointerId) return
    dragRef.current = null
    draggedClickRef.current = suppressClick && drag.isDragging ? drag.pointerId : null
    setIsDragScrolling(false)
    if (drag.target.hasPointerCapture(drag.pointerId))
      drag.target.releasePointerCapture(drag.pointerId)
  }

  function handleClickCapture(event: ReactMouseEvent<HTMLDivElement>): void {
    const pointerId = draggedClickRef.current
    draggedClickRef.current = null
    if (
      event.detail !== 0 &&
      event.nativeEvent instanceof PointerEvent &&
      event.nativeEvent.pointerId === pointerId
    ) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  return (
    <div className={styles.tabBar} role="tablist" aria-label={t('debug.tabBarAriaLabel')}>
      <div
        ref={scrollContainerRef}
        className={`${styles.tabBarScroll} ${isDragScrolling ? styles.tabBarScrollDragging : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(event) => endDrag(event, true)}
        onPointerCancel={(event) => endDrag(event, false)}
        onLostPointerCapture={(event) => endDrag(event, false)}
        onClickCapture={handleClickCapture}
      >
        {tabs.map((tab, index) => {
          const badgeLabel = tab.badgeCount && tab.badgeCount > 0 ? String(tab.badgeCount) : null

          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`debug-tab-${tab.id}`}
              aria-selected={activeTab === tab.id}
              tabIndex={activeTab === tab.id ? 0 : -1}
              onKeyDown={(event) => {
                const next = {
                  ArrowLeft: (index + tabs.length - 1) % tabs.length,
                  ArrowRight: (index + 1) % tabs.length,
                  Home: 0,
                  End: tabs.length - 1,
                }
                if (!Object.hasOwn(next, event.key)) return
                event.preventDefault()
                const target = next[event.key as keyof typeof next]
                scrollContainerRef.current
                  ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                  [target]?.focus()
                onTabChange(tabs[target]!.id)
              }}
              aria-controls={`debug-tabpanel-${tab.id}`}
              className={styles.tabButton}
              data-active={activeTab === tab.id}
              onClick={() => onTabChange(tab.id)}
            >
              <span className={styles.tabLabel}>{tab.label}</span>
              {!!badgeLabel && <span className={styles.tabBadge}>{badgeLabel}</span>}
            </button>
          )
        })}
      </div>
    </div>
  )
}
