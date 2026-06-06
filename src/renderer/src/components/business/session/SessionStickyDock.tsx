import { useEffect, useMemo, useRef, useState } from 'react'
import { CaretDownIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils/style/style.utils'
import type { ReactElement, ReactNode } from 'react'

import type { TimerLease } from '@velaros/core/utils/TimerScope'

import { useTimerScope } from '@hooks/generic'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/business/session/SessionStickyDock.module.css'

const cx = StyleUtils.bindCx(styles)

const PeekCollapseMs = 4200
const EmptySpotlightItemIds: string[] = []

export interface SessionStickyDockItem {
  id: string
  content: ReactNode
  createdAt?: number
}

export interface SessionStickyDockProps {
  items: SessionStickyDockItem[]
  /** 初始是否收起；组件库 fixture 可传 false 展示展开态。 */
  initialCollapsed?: boolean
  /** 变化时自动展开一次；用于计划更新这类临时顶层提示。 */
  autoRevealKey?: string
  /** 自动展开的持续时间。 */
  autoRevealDurationMs?: number
  /** 自动展开期间只展示这些条目；用户手动展开时仍展示全部。 */
  spotlightItemIds?: string[]
  /** 与 ChatConversationPane variant 一致，用于抵消 messageListInner 的顶 padding。 */
  variant?: 'default' | 'side'
}

export function SessionStickyDock({
  autoRevealDurationMs = PeekCollapseMs,
  autoRevealKey,
  initialCollapsed = true,
  items,
  spotlightItemIds = EmptySpotlightItemIds,
  variant = 'default',
}: SessionStickyDockProps): Nullable<ReactElement> {
  const { t } = useI18n()
  const [collapsed, setCollapsed] = useState(initialCollapsed)
  const [spotlightActive, setSpotlightActive] = useState(false)
  const timers = useTimerScope('SessionStickyDock')
  const peekTimerRef = useRef<TimerLease>(null)
  const prevLenRef = useRef(0)
  const prevAutoRevealKeyRef = useRef<string | undefined>(autoRevealKey)
  const skipMountPeekRef = useRef(true)
  const spotlightIdSet = useMemo(() => new Set(spotlightItemIds), [spotlightItemIds])

  useEffect(() => {
    if (items.length === 0) {
      setCollapsed(true)
      setSpotlightActive(false)
    }
  }, [items.length])

  useEffect(() => {
    if (autoRevealKey) {
      prevLenRef.current = items.length
      return
    }
    if (skipMountPeekRef.current) {
      skipMountPeekRef.current = false
      prevLenRef.current = items.length
      return
    }
    if (items.length > prevLenRef.current) {
      setCollapsed(false)
      setSpotlightActive(false)
      if (peekTimerRef.current) {
        peekTimerRef.current.cancel()
      }
      peekTimerRef.current = timers.after(PeekCollapseMs, () => setCollapsed(true), {
        label: 'sessionStickyDock.peekCollapse',
      })
    }
    prevLenRef.current = items.length
    return () => {
      if (peekTimerRef.current) {
        peekTimerRef.current.cancel()
      }
    }
  }, [autoRevealKey, items.length, timers])

  useEffect(() => {
    if (!autoRevealKey) {
      prevAutoRevealKeyRef.current = autoRevealKey
      setSpotlightActive(false)
      return
    }

    if (autoRevealKey === prevAutoRevealKeyRef.current) return

    prevAutoRevealKeyRef.current = autoRevealKey
    setCollapsed(false)
    setSpotlightActive(spotlightIdSet.size > 0)
    if (peekTimerRef.current) {
      peekTimerRef.current.cancel()
    }
    peekTimerRef.current = timers.after(
      autoRevealDurationMs,
      () => {
        setCollapsed(true)
        setSpotlightActive(false)
      },
      {
        label: 'sessionStickyDock.autoReveal',
      }
    )

    return () => {
      if (peekTimerRef.current) {
        peekTimerRef.current.cancel()
      }
    }
  }, [autoRevealDurationMs, autoRevealKey, spotlightIdSet, timers])

  if (items.length === 0) return null

  const handleTriggerClick = (): void => {
    if (peekTimerRef.current) {
      peekTimerRef.current.cancel()
      peekTimerRef.current = null
    }
    if (!collapsed && spotlightActive) {
      setSpotlightActive(false)
      return
    }
    setSpotlightActive(false)
    setCollapsed((value) => !value)
  }
  const visibleItems =
    spotlightActive && spotlightIdSet.size > 0
      ? items.filter((item) => spotlightIdSet.has(item.id))
      : items

  return (
    <section
      className={cx('root', variant === 'side' && 'rootSide')}
      aria-label={t('sessionStickyDock.barLabel')}
    >
      <div className={styles.dockLayer}>
        <div className={cx('curtain', !collapsed && 'curtainOpen')}>
          <div className={styles.fabricClip}>
            <div className={styles.fabric}>
              <div className={styles.fabricInner}>
                {visibleItems.map((entry) => (
                  <div key={entry.id} className={styles.itemBlock}>
                    {entry.content}
                  </div>
                ))}
              </div>
            </div>
          </div>
          <button
            type="button"
            className={styles.detailToggle}
            onClick={handleTriggerClick}
            aria-expanded={!collapsed}
            aria-label={collapsed ? t('sessionStickyDock.expandDetails') : t('sessionStickyDock.collapseDetails')}
            title={collapsed ? t('sessionStickyDock.expandDetails') : t('sessionStickyDock.collapseDetails')}
          >
            <span
              className={cx('detailToggleIcon', !collapsed && 'detailToggleIconOpen')}
              aria-hidden
            >
              <CaretDownIcon className={styles.chevronGlyph} weight="bold" />
            </span>
          </button>
        </div>
      </div>
    </section>
  )
}
