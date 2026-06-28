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
import {
  CaretDownIcon,
  CaretRightIcon,
  DotsThreeIcon,
  FolderSimpleIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
} from '@phosphor-icons/react'

import type { TimerLease } from '@velaros/core/utils/TimerScope'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'
import { Stack } from '@velaros/ui/primitives/layout/Stack'

import { useTimerScope } from '@hooks/generic'
import { useSidebarSessionBackgroundTasks } from '@hooks/shell/useSidebarSessionBackgroundTasks'
import { useSidebarSessionFolders } from '@hooks/shell/useSidebarSessionFolders'
import { useI18n } from '@/i18n'

import type { SidebarSessionFolder } from './sidebarSessionFolders'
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

const SidebarSessionFolderMenuRootAttribute = 'data-sidebar-session-folder-menu-root'

interface SidebarSessionKeyboardItem {
  id: string
  kind: 'folder' | 'session'
}

function isEditableKeyboardTarget(target: Nullable<EventTarget>): boolean {
  if (!(target instanceof HTMLElement)) return false

  return !!target.closest('input, textarea, [contenteditable="true"]')
}

export function SidebarSessionList({ control }: SidebarSessionListProps): ReactElement {
  const { t } = useI18n()
  const timers = useTimerScope('SidebarSessionList')
  const {
    collapsed,
    sessions,
    knownSessionIds,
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
  const folderModel = useSidebarSessionFolders({
    sessions,
    knownSessionIds,
    activeSessionId,
    onStartNewSession: actions.onStartNewSession,
  })
  const sessionIds = useMemo(() => sessions.map((session) => session.id), [sessions])
  const uniqueSessionIds = useMemo(() => [...new Set(sessionIds)], [sessionIds])
  const { runningSessionIds, refresh: refreshRunningBackgroundTasks } =
    useSidebarSessionBackgroundTasks(uniqueSessionIds, { enabled: !collapsed })
  const keyboardItems = useMemo<SidebarSessionKeyboardItem[]>(() => {
    const items: SidebarSessionKeyboardItem[] = []

    for (const { folder, sessions: folderSessions } of folderModel.state.groupedSessions.folders) {
      items.push({
        id: getSidebarSessionKeyboardItemId('folder', folder.id),
        kind: 'folder',
      })

      if (folderModel.state.collapsedFolderIds.has(folder.id)) {
        continue
      }

      for (const session of folderSessions) {
        items.push({
          id: getSidebarSessionKeyboardItemId('session', session.itemId),
          kind: 'session',
        })
      }
    }

    for (const session of folderModel.state.groupedSessions.ungrouped) {
      items.push({
        id: getSidebarSessionKeyboardItemId('session', session.itemId),
        kind: 'session',
      })
    }

    return items
  }, [folderModel.state.collapsedFolderIds, folderModel.state.groupedSessions])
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
    const nextItemId = keyboardItems.some((item) => item.id === activeItemId)
      ? activeItemId
      : keyboardItems[0]?.id

    if (nextItemId) {
      focusKeyboardItem(nextItemId)
    }
  }, [activeSessionId, activeWorkspaceContextId, focusKeyboardItem, keyboardItems, sessions])

  const focusAdjacentKeyboardItem = useCallback(
    (currentItemId: Nullable<string>, direction: 1 | -1): void => {
      if (keyboardItems.isEmpty) return

      const currentIndex = currentItemId
        ? keyboardItems.findIndex((item) => item.id === currentItemId)
        : -1
      const activeSessionItem = sessions.find(
        (session) =>
          session.id === activeSessionId && session.workspaceContextId === activeWorkspaceContextId
      )
      const activeItemId = getSidebarSessionKeyboardItemId(
        'session',
        activeSessionItem?.itemId ?? activeSessionId
      )
      const fallbackIndex = keyboardItems.findIndex((item) => item.id === activeItemId)
      const baseIndex = currentIndex >= 0 ? currentIndex : Math.max(fallbackIndex, 0)
      const nextIndex = (baseIndex + direction + keyboardItems.length) % keyboardItems.length

      focusKeyboardItem(keyboardItems[nextIndex].id)
    },
    [activeSessionId, activeWorkspaceContextId, focusKeyboardItem, keyboardItems, sessions]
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

  useEffect(() => {
    if (!folderModel.state.openFolderMenuId) return

    const handlePointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (
        target instanceof Element &&
        target.closest(
          `[${SidebarSessionFolderMenuRootAttribute}="${folderModel.state.openFolderMenuId}"]`
        )
      )
        return

      folderModel.actions.setOpenFolderMenuId(null)
    }

    document.addEventListener('pointerdown', handlePointerDown, { capture: true })
    return (): void => {
      document.removeEventListener('pointerdown', handlePointerDown, { capture: true })
    }
  }, [folderModel.actions.setOpenFolderMenuId, folderModel.state.openFolderMenuId])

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
      folderModel.actions.setOpenFolderMenuId(null)

      const currentItemId = currentItemElement?.getAttribute(SidebarSessionKeyboardItemAttribute)
      const direction = event.key === 'ArrowDown' ? 1 : -1

      focusAdjacentKeyboardItem(toNullable(currentItemId), direction)
    },
    [
      actions,
      focusAdjacentKeyboardItem,
      folderModel.actions.setOpenFolderMenuId,
      keyboardNavigationActive,
    ]
  )

  useEffect(() => {
    if (collapsed) return

    const handleWindowKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return

      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return

      if (
        searchOpen ||
        isPresent(folderModel.state.renamingFolderId) ||
        isPresent(state.openMenuItemId) ||
        isPresent(folderModel.state.openFolderMenuId) ||
        isEditableKeyboardTarget(event.target)
      )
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
      folderModel.actions.setOpenFolderMenuId(null)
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
    folderModel.actions.setOpenFolderMenuId,
    folderModel.state.openFolderMenuId,
    folderModel.state.renamingFolderId,
    pulseTransientKeyboardNavigation,
    searchOpen,
    state.openMenuItemId,
  ])

  const renderFolder = (folder: SidebarSessionFolder, folderSessions: typeof sessions) => {
    const folderCollapsed = folderModel.state.collapsedFolderIds.has(folder.id)
    const isRenaming = folderModel.state.renamingFolderId === folder.id

    return (
      <li key={folder.id} className={styles.sessionFolderGroup}>
        <div className={styles.sessionFolderHeader}>
          <Button
            {...{
              [SidebarSessionKeyboardItemAttribute]: getSidebarSessionKeyboardItemId(
                'folder',
                folder.id
              ),
            }}
            variant="ghost"
            size="sm"
            className={styles.sessionFolderMain}
            onClick={() => folderModel.actions.toggleFolder(folder.id)}
          >
            {folderCollapsed ? (
              <CaretRightIcon className={styles.sessionFolderChevronIcon} />
            ) : (
              <CaretDownIcon className={styles.sessionFolderChevronIcon} />
            )}
            <FolderSimpleIcon className={styles.sessionFolderGlyphIcon} />
            {isRenaming ? (
              <Input
                value={folderModel.state.renamingFolderTitle}
                variant="ghost"
                size="sm"
                className={styles.sessionInput}
                autoFocus
                onChange={(event) => folderModel.actions.setRenamingFolderTitle(event.target.value)}
                onClick={(event) => event.stopPropagation()}
                onBlur={() =>
                  folderModel.actions.renameFolder(folder.id, folderModel.state.renamingFolderTitle)
                }
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    folderModel.actions.renameFolder(
                      folder.id,
                      folderModel.state.renamingFolderTitle
                    )
                  }

                  if (event.key === 'Escape') {
                    event.preventDefault()
                    folderModel.actions.cancelRenamingFolder()
                  }
                }}
              />
            ) : (
              <Text className={styles.sessionFolderTitle} truncate>
                {folder.name}
              </Text>
            )}
            <span className={styles.sessionFolderCount}>{folderSessions.length}</span>
          </Button>

          <div
            className={`${styles.sessionActions} ${styles.sessionFolderActions} ${
              folderModel.state.openFolderMenuId === folder.id
                ? styles.sessionFolderActionsOpen
                : ''
            }`}
          >
            <IconButton
              label={t('sidebar.newSessionInFolder')}
              size="icon-sm"
              className={styles.sessionAction}
              onClick={(event) => {
                event.stopPropagation()
                folderModel.actions.startNewSessionInFolder(folder.id)
              }}
            >
              <PlusIcon className={styles.sessionActionIcon} />
            </IconButton>
            <div
              {...{ [SidebarSessionFolderMenuRootAttribute]: folder.id }}
              className={styles.sessionMenuRoot}
            >
              <IconButton
                label={t('sidebar.more')}
                size="icon-sm"
                className={styles.sessionAction}
                aria-expanded={folderModel.state.openFolderMenuId === folder.id}
                onClick={(event) => {
                  event.stopPropagation()
                  actions.onCloseMenu()
                  folderModel.actions.setOpenFolderMenuId(
                    folderModel.state.openFolderMenuId === folder.id ? null : folder.id
                  )
                }}
              >
                <DotsThreeIcon className={styles.sessionActionIcon} />
              </IconButton>

              {folderModel.state.openFolderMenuId === folder.id && (
                <div className={styles.sessionMenu} onClick={(event) => event.stopPropagation()}>
                  <IconButton
                    label={t('sidebar.renameFolder')}
                    size="icon-sm"
                    className={styles.sessionMenuItem}
                    onClick={() => {
                      folderModel.actions.setOpenFolderMenuId(null)
                      folderModel.actions.beginRenamingFolder(folder.id, folder.name)
                    }}
                  >
                    <PencilSimpleIcon size={12} />
                  </IconButton>
                  <IconButton
                    label={t('sidebar.deleteFolder')}
                    variant="destructiveGhost"
                    size="icon-sm"
                    className={styles.sessionMenuItem}
                    onClick={() => folderModel.actions.deleteFolder(folder.id)}
                  >
                    <TrashIcon size={12} />
                  </IconButton>
                </div>
              )}
            </div>
          </div>
        </div>

        {!folderCollapsed && !folderSessions.isEmpty && (
          <ul className={styles.sessionFolderList}>
            {folderSessions.map((session) => (
              <SidebarSessionRow
                key={session.itemId}
                control={{
                  session,
                  folders: folderModel.state.folderConfig.folders,
                  sessionFolderId: folder.id,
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
                  onAssignSessionToFolder: folderModel.actions.assignSessionToFolder,
                  onMoveSessionToNewFolder: folderModel.actions.moveSessionToNewFolder,
                  onRemoveSessionFromFolder: folderModel.actions.removeSessionFromFolder,
                }}
              />
            ))}
          </ul>
        )}
      </li>
    )
  }

  return (
    <>
      {!collapsed && (
        <SidebarSessionHeader
          keyboardNavigationActive={keyboardNavigationActive}
          keyboardNavigationVisualActive={visualKeyboardNavigationActive}
          sessionsLabelId={sessionsLabelId}
          onStartNewSession={actions.onStartNewSession}
          onCreateFolder={folderModel.actions.createAndRenameFolder}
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
              {folderModel.state.groupedSessions.folders.map(
                ({ folder, sessions: folderSessions }) => renderFolder(folder, folderSessions)
              )}
              {folderModel.state.groupedSessions.ungrouped.map((session) => (
                <SidebarSessionRow
                  key={session.itemId}
                  control={{
                    session,
                    folders: folderModel.state.folderConfig.folders,
                    sessionFolderId: toNullable(
                      folderModel.state.folderConfig.sessionFolderMap[session.id]
                    ),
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
                    onAssignSessionToFolder: folderModel.actions.assignSessionToFolder,
                    onMoveSessionToNewFolder: folderModel.actions.moveSessionToNewFolder,
                    onRemoveSessionFromFolder: folderModel.actions.removeSessionFromFolder,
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
