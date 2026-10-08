import {
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  useCallback,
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

function suppressNextClickAfterDrag(): void {
  const preventClick = (event: Event): void => {
    event.preventDefault()
    event.stopPropagation()
    window.removeEventListener('click', preventClick, true)
  }

  window.addEventListener('click', preventClick, true)
}

export function DebugPanelTabBar({
  tabs,
  activeTab,
  onTabChange,
}: DebugPanelTabBarProps): ReactElement {
  const { t } = useI18n()
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const [isDragScrolling, setIsDragScrolling] = useState(false)
  const activeDragEndRef = useRef<Nullable<() => void>>(null)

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

      event.preventDefault()
      container.scrollLeft += delta
    }

    container.addEventListener('wheel', handleWheel, { passive: false })
    return () => container.removeEventListener('wheel', handleWheel)
  }, [])

  const handleScrollContainerMouseDown = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>): void => {
      if (event.button !== 0) return

      const container = scrollContainerRef.current
      if (!container) return

      const startX = event.clientX
      const startScrollLeft = container.scrollLeft
      let isDragging = false

      const handleMouseMove = (moveEvent: globalThis.MouseEvent): void => {
        const deltaX = moveEvent.clientX - startX
        if (!isDragging && Math.abs(deltaX) >= DRAG_SCROLL_THRESHOLD_PX) {
          isDragging = true
          setIsDragScrolling(true)
        }
        if (!isDragging) return

        moveEvent.preventDefault()
        container.scrollLeft = startScrollLeft - deltaX
      }

      const endDrag = (): void => {
        window.removeEventListener('mousemove', handleMouseMove)
        window.removeEventListener('mouseup', endDrag)
        activeDragEndRef.current = null
        setIsDragScrolling(false)
        if (isDragging) {
          suppressNextClickAfterDrag()
        }
      }

      activeDragEndRef.current = endDrag
      window.addEventListener('mousemove', handleMouseMove)
      window.addEventListener('mouseup', endDrag)
    },
    []
  )

  const handleScrollContainerMouseLeave = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>): void => {
      if (event.buttons !== 0) return
      activeDragEndRef.current?.()
    },
    []
  )

  return (
    <div className={styles.tabBar} role="tablist" aria-label={t('debug.tabBarAriaLabel')}>
      <div
        ref={scrollContainerRef}
        className={`${styles.tabBarScroll} ${isDragScrolling ? styles.tabBarScrollDragging : ''}`}
        onMouseDown={handleScrollContainerMouseDown}
        onMouseLeave={handleScrollContainerMouseLeave}
      >
        {tabs.map((tab) => {
          const badgeLabel = tab.badgeCount && tab.badgeCount > 0 ? String(tab.badgeCount) : null

          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`debug-tab-${tab.id}`}
              aria-selected={activeTab === tab.id}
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
