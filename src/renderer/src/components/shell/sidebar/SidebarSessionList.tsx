import {
  type KeyboardEvent,
  type ReactElement,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'

import type { TimerLease } from '@velaros/core/utils/TimerScope'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'
import { Stack } from '@velaros/ui/primitives/layout/Stack'

import { useTimerScope } from '@hooks/generic'
import { useSidebarSessionBackgroundTasks } from '@hooks/shell/useSidebarSessionBackgroundTasks'

import { SidebarSessionHeader } from './SidebarSessionHeader'
import {
  getSidebarSessionKeyboardItemId,
  SidebarSessionKeyboardItemAttribute,
  type SidebarSessionListControl,
} from './sidebarSessionList.shared'
import { SidebarSessionRow } from './SidebarSessionRow'
import { SidebarSessionSearchDialog } from './SidebarSessionSearchDialog'

import styles from '@/styles/components/shell/Sidebar.module.css'

interface SidebarSessionListProps {
  control: SidebarSessionListControl
}

function isEditableKeyboardTarget(target: Nullable<EventTarget>): boolean {
  if (!(target instanceof HTMLElement)) return false

  return !!target.closest('input, textarea, [contenteditable="true"]')
}

export function SidebarSessionList({ control }: SidebarSessionListProps): ReactElement {
  const timers = useTimerScope('SidebarSessionList')
  const {
    collapsed,
    sessions,
    newSessionKind,
    activeSessionId,
    activeWorkspaceContextId,
    isDeleteDisabled,
    deletingSessionId,
    state,
    actions,
  } = control

  const sessionsLabelId = useId()
  const sessionListRef = useRef<HTMLUListElement>(null)
  const scrollHideTimerRef = useRef<Nullable<TimerLease>>(null)
  const [scrollBarVisible, setScrollBarVisible] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [keyboardNavigationActive, setKeyboardNavigationActive] = useState(false)
  const [transientKeyboardNavigationActive, setTransientKeyboardNavigationActive] = useState(false)
  const restoreKeyboardNavigationOnExpandRef = useRef(false)
  const sidebarWasCollapsedRef = useRef(collapsed)
  const keyboardNavigationWasActiveRef = useRef(false)
  const transientKeyboardNavigationTimerRef = useRef<Nullable<TimerLease>>(null)
  const sessionIds = useMemo(() => sessions.map((session) => session.id), [sessions])
  const uniqueSessionIds = useMemo(() => [...new Set(sessionIds)], [sessionIds])
  const { runningSessionIds, refresh: refreshRunningBackgroundTasks } =
    useSidebarSessionBackgroundTasks(uniqueSessionIds, { enabled: !collapsed })
  // 一行一个 folder（对话）。工作区成员的切换由右侧顶部切换器承担，侧边栏不再内嵌分组。
  const keyboardItemIds = useMemo(
    () => sessions.map((session) => getSidebarSessionKeyboardItemId('session', session.itemId)),
    [sessions]
  )
  const visualKeyboardNavigationActive =
    keyboardNavigationActive || transientKeyboardNavigationActive

  const revealScrollBar = useCallback((): void => {
    setScrollBarVisible(true)
    scrollHideTimerRef.current?.cancel()
    scrollHideTimerRef.current = timers.after(900, () => {
      setScrollBarVisible(false)
      scrollHideTimerRef.current = null
    })
  }, [timers])

  useEffect(
    () => (): void => {
      transientKeyboardNavigationTimerRef.current?.cancel()
      scrollHideTimerRef.current?.cancel()
    },
    []
  )

  const focusKeyboardItem = useCallback((itemId: string): void => {
    const target = Array.from(
      sessionListRef.current?.querySelectorAll<HTMLElement>(
        `[${SidebarSessionKeyboardItemAttribute}]`
      ) ?? []
    ).find((element) => element.getAttribute(SidebarSessionKeyboardItemAttribute) === itemId)

    target?.focus({ preventScroll: false })
  }, [])

  const focusActiveKeyboardItem = useCallback((): void => {
    const activeSessionItem = sessions.find(
      (session) =>
        session.id === activeSessionId && session.workspaceContextId === activeWorkspaceContextId
    )
    const activeItemId = getSidebarSessionKeyboardItemId(
      'session',
      activeSessionItem?.itemId ?? activeSessionId
    )
    const nextItemId = keyboardItemIds.includes(activeItemId) ? activeItemId : keyboardItemIds[0]

    if (nextItemId) {
      focusKeyboardItem(nextItemId)
    }
  }, [activeSessionId, activeWorkspaceContextId, focusKeyboardItem, keyboardItemIds, sessions])

  const focusAdjacentKeyboardItem = useCallback(
    (currentItemId: Nullable<string>, direction: 1 | -1): void => {
      if (keyboardItemIds.isEmpty) return

      const currentIndex = currentItemId ? keyboardItemIds.indexOf(currentItemId) : -1
      const activeSessionItem = sessions.find(
        (session) =>
          session.id === activeSessionId && session.workspaceContextId === activeWorkspaceContextId
      )
      const activeItemId = getSidebarSessionKeyboardItemId(
        'session',
        activeSessionItem?.itemId ?? activeSessionId
      )
      const fallbackIndex = keyboardItemIds.indexOf(activeItemId)
      const baseIndex = currentIndex >= 0 ? currentIndex : Math.max(fallbackIndex, 0)
      const nextIndex = (baseIndex + direction + keyboardItemIds.length) % keyboardItemIds.length

      focusKeyboardItem(keyboardItemIds[nextIndex])
    },
    [activeSessionId, activeWorkspaceContextId, focusKeyboardItem, keyboardItemIds, sessions]
  )

  const pulseTransientKeyboardNavigation = useCallback((): void => {
    transientKeyboardNavigationTimerRef.current?.cancel()

    setTransientKeyboardNavigationActive(true)
    transientKeyboardNavigationTimerRef.current = timers.after(
      700,
      () => {
        setTransientKeyboardNavigationActive(false)
        transientKeyboardNavigationTimerRef.current = null
      },
      { label: 'sidebar.keyboardNavigation.transient' }
    )
  }, [timers])

  useEffect(() => {
    const wasCollapsed = sidebarWasCollapsedRef.current

    if (collapsed && !wasCollapsed) {
      restoreKeyboardNavigationOnExpandRef.current = keyboardNavigationActive
      setTransientKeyboardNavigationActive(false)
      transientKeyboardNavigationTimerRef.current?.cancel()
      transientKeyboardNavigationTimerRef.current = null
      if (keyboardNavigationActive) {
        setKeyboardNavigationActive(false)
      }
      sidebarWasCollapsedRef.current = collapsed
      return
    }

    if (!collapsed && wasCollapsed && restoreKeyboardNavigationOnExpandRef.current) {
      restoreKeyboardNavigationOnExpandRef.current = false
      setKeyboardNavigationActive(true)
    }

    sidebarWasCollapsedRef.current = collapsed
  }, [collapsed, keyboardNavigationActive])

  useEffect(() => {
    if (!keyboardNavigationActive) {
      keyboardNavigationWasActiveRef.current = false
      return
    }

    if (keyboardNavigationWasActiveRef.current) return

    keyboardNavigationWasActiveRef.current = true
    const frame = timers.nextFrame(focusActiveKeyboardItem, {
      label: 'sidebar.keyboardNavigation.focusActive',
    })
    return (): void => {
      frame.cancel()
    }
  }, [focusActiveKeyboardItem, keyboardNavigationActive, timers])

  const toggleKeyboardNavigation = useCallback((): void => {
    setKeyboardNavigationActive((active) => !active)
  }, [])

  const handleSessionListKeyDown = useCallback(
    (event: KeyboardEvent<HTMLUListElement>): void => {
      if (!keyboardNavigationActive || isEditableKeyboardTarget(event.target)) return

      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return

      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return

      const targetElement = event.target instanceof HTMLElement ? event.target : null
      const currentItemElement = toNullable(
        targetElement?.closest<HTMLElement>(`[${SidebarSessionKeyboardItemAttribute}]`)
      )

      if (!currentItemElement && event.target !== event.currentTarget) return

      event.preventDefault()
      actions.onCloseMenu()

      const currentItemId = currentItemElement?.getAttribute(SidebarSessionKeyboardItemAttribute)
      const direction = event.key === 'ArrowDown' ? 1 : -1

      focusAdjacentKeyboardItem(toNullable(currentItemId), direction)
    },
    [actions, focusAdjacentKeyboardItem, keyboardNavigationActive]
  )

  useEffect(() => {
    if (collapsed) return

    const handleWindowKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return

      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return

      if (searchOpen || isPresent(state.openMenuItemId) || isEditableKeyboardTarget(event.target))
        return

      const targetElement = event.target instanceof HTMLElement ? event.target : null
      const currentItemElement = toNullable(
        targetElement?.closest<HTMLElement>(`[${SidebarSessionKeyboardItemAttribute}]`)
      )
      const currentItemId = currentItemElement?.getAttribute(SidebarSessionKeyboardItemAttribute)
      const direction = event.key === 'ArrowDown' ? 1 : -1

      event.preventDefault()
      event.stopPropagation()
      actions.onCloseMenu()
      pulseTransientKeyboardNavigation()
      focusAdjacentKeyboardItem(toNullable(currentItemId), direction)
    }

    window.addEventListener('keydown', handleWindowKeyDown, { capture: true })
    return (): void => {
      window.removeEventListener('keydown', handleWindowKeyDown, { capture: true })
    }
  }, [
    actions,
    collapsed,
    focusAdjacentKeyboardItem,
    pulseTransientKeyboardNavigation,
    searchOpen,
    state.openMenuItemId,
  ])

  return (
    <>
      {!collapsed && (
        <SidebarSessionHeader
          keyboardNavigationActive={keyboardNavigationActive}
          keyboardNavigationVisualActive={visualKeyboardNavigationActive}
          sessionsLabelId={sessionsLabelId}
          onStartNewSession={actions.onStartNewSession}
          onOpenSearch={() => setSearchOpen(true)}
          onToggleKeyboardNavigation={toggleKeyboardNavigation}
        />
      )}

      <SidebarSessionSearchDialog
        open={searchOpen}
        sessions={sessions}
        sessionKind={newSessionKind}
        activeSessionId={activeSessionId}
        activeWorkspaceContextId={activeWorkspaceContextId}
        onOpenChange={setSearchOpen}
        onNavigateChat={actions.onNavigateChat}
        onNavigateDev={actions.onNavigateDev}
        onSelectSession={actions.onSelectSession}
      />

      <ScrollArea
        className={`${styles.body} ${scrollBarVisible ? styles.bodyScrollActive : ''}`}
        onScroll={revealScrollBar}
      >
        {!collapsed && (
          <Stack asChild gap="xs">
            <ul
              ref={sessionListRef}
              className={`${styles.sessionList} ${
                visualKeyboardNavigationActive ? styles.sessionListKeyboardActive : ''
              }`}
              aria-labelledby={sessionsLabelId}
              onKeyDown={handleSessionListKeyDown}
            >
              {sessions.map((session) => (
                <SidebarSessionRow
                  key={session.itemId}
                  control={{
                    session,
                    activeSessionId,
                    activeWorkspaceContextId,
                    isDeleteDisabled,
                    deletingSessionId,
                    hasRunningBackgroundTasks: runningSessionIds.has(session.id),
                    onRefreshRunningBackgroundTasks: () => {
                      void refreshRunningBackgroundTasks()
                    },
                    state,
                    actions,
                  }}
                />
              ))}
            </ul>
          </Stack>
        )}
      </ScrollArea>
    </>
  )
}
