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
import { Button } from '@velaros/ui-foundation/buttons/Button'
import { IconButton } from '@velaros/ui-foundation/buttons/IconButton'
import { Text } from '@velaros/ui-foundation/display/Text'
import { Input } from '@velaros/ui-foundation/forms/Input'
import { ScrollArea } from '@velaros/ui-foundation/layout/ScrollArea'
import { Stack } from '@velaros/ui-foundation/layout/Stack'

import { useTimerScope } from '@hooks/generic'
import { useI18n } from '@/i18n'

import {
  createSidebarSessionFolder,
  loadSidebarSessionFolderConfig,
  normalizeSidebarSessionFolderConfig,
  saveSidebarSessionFolderConfig,
  type SidebarSessionFolder,
  type SidebarSessionFolderConfig,
} from './sidebarSessionFolders'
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

function sameFolderConfig(
  left: SidebarSessionFolderConfig,
  right: SidebarSessionFolderConfig
): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function isEditableKeyboardTarget(target: Nullable<EventTarget>): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }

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
  const [folderConfig, setFolderConfig] = useState<SidebarSessionFolderConfig>(() =>
    loadSidebarSessionFolderConfig()
  )
  const [collapsedFolderIds, setCollapsedFolderIds] = useState<Set<string>>(
    () => new Set(folderConfig.folders.map((folder) => folder.id))
  )
  const [renamingFolderId, setRenamingFolderId] = useState<Nullable<string>>(null)
  const [renamingFolderTitle, setRenamingFolderTitle] = useState('')
  const [openFolderMenuId, setOpenFolderMenuId] = useState<Nullable<string>>(null)
  const folderIds = useMemo(
    () => new Set(folderConfig.folders.map((folder) => folder.id)),
    [folderConfig.folders]
  )
  const groupedSessions = useMemo(() => {
    const grouped = new Map<string, typeof sessions>()
    const ungrouped: typeof sessions = []

    for (const session of sessions) {
      const folderId = folderConfig.sessionFolderMap[session.id]
      if (folderId && folderIds.has(folderId)) {
        grouped.set(folderId, [...(grouped.get(folderId) ?? []), session])
        continue
      }

      ungrouped.push(session)
    }

    return {
      folders: folderConfig.folders.map((folder) => ({
        folder,
        sessions: grouped.get(folder.id) ?? [],
      })),
      ungrouped,
    }
  }, [folderConfig.folders, folderConfig.sessionFolderMap, folderIds, sessions])
  const keyboardItems = useMemo<SidebarSessionKeyboardItem[]>(() => {
    const items: SidebarSessionKeyboardItem[] = []

    for (const { folder, sessions: folderSessions } of groupedSessions.folders) {
      items.push({
        id: getSidebarSessionKeyboardItemId('folder', folder.id),
        kind: 'folder',
      })

      if (collapsedFolderIds.has(folder.id)) {
        continue
      }

      for (const session of folderSessions) {
        items.push({
          id: getSidebarSessionKeyboardItemId('session', session.id),
          kind: 'session',
        })
      }
    }

    for (const session of groupedSessions.ungrouped) {
      items.push({
        id: getSidebarSessionKeyboardItemId('session', session.id),
        kind: 'session',
      })
    }

    return items
  }, [collapsedFolderIds, groupedSessions])
  const visualKeyboardNavigationActive =
    keyboardNavigationActive || transientKeyboardNavigationActive

  useEffect(() => {
    const validSessionIds = new Set(knownSessionIds)
    setFolderConfig((current) => {
      const next = normalizeSidebarSessionFolderConfig(current, validSessionIds)
      return sameFolderConfig(current, next) ? current : next
    })
  }, [knownSessionIds])

  useEffect(() => {
    saveSidebarSessionFolderConfig(folderConfig)
  }, [folderConfig])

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
    const activeItemId = getSidebarSessionKeyboardItemId('session', activeSessionId)
    const nextItemId = keyboardItems.some((item) => item.id === activeItemId)
      ? activeItemId
      : keyboardItems[0]?.id

    if (nextItemId) {
      focusKeyboardItem(nextItemId)
    }
  }, [activeSessionId, focusKeyboardItem, keyboardItems])

  const focusAdjacentKeyboardItem = useCallback(
    (currentItemId: Nullable<string>, direction: 1 | -1): void => {
      if (keyboardItems.isEmpty) {
        return
      }

      const currentIndex = currentItemId
        ? keyboardItems.findIndex((item) => item.id === currentItemId)
        : -1
      const activeItemId = getSidebarSessionKeyboardItemId('session', activeSessionId)
      const fallbackIndex = keyboardItems.findIndex((item) => item.id === activeItemId)
      const baseIndex = currentIndex >= 0 ? currentIndex : Math.max(fallbackIndex, 0)
      const nextIndex = (baseIndex + direction + keyboardItems.length) % keyboardItems.length

      focusKeyboardItem(keyboardItems[nextIndex].id)
    },
    [activeSessionId, focusKeyboardItem, keyboardItems]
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

    if (keyboardNavigationWasActiveRef.current) {
      return
    }

    keyboardNavigationWasActiveRef.current = true
    const frame = timers.nextFrame(focusActiveKeyboardItem, {
      label: 'sidebar.keyboardNavigation.focusActive',
    })
    return (): void => {
      frame.cancel()
    }
  }, [focusActiveKeyboardItem, keyboardNavigationActive, timers])

  useEffect(() => {
    if (!openFolderMenuId) {
      return
    }

    const handlePointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (
        target instanceof Element &&
        target.closest(`[${SidebarSessionFolderMenuRootAttribute}="${openFolderMenuId}"]`)
      ) {
        return
      }

      setOpenFolderMenuId(null)
    }

    document.addEventListener('pointerdown', handlePointerDown, { capture: true })
    return (): void => {
      document.removeEventListener('pointerdown', handlePointerDown, { capture: true })
    }
  }, [openFolderMenuId])

  useEffect(() => {
    const activeFolderId = folderConfig.sessionFolderMap[activeSessionId]
    if (!activeFolderId) {
      return
    }

    setCollapsedFolderIds((current) => {
      if (!current.has(activeFolderId)) {
        return current
      }

      const next = new Set(current)
      next.delete(activeFolderId)
      return next
    })
  }, [activeSessionId, folderConfig.sessionFolderMap])

  const createFolder = useCallback(
    (name = t('sidebar.defaultFolderName')): SidebarSessionFolder => {
      const folder = createSidebarSessionFolder(name, folderConfig.folders)
      setFolderConfig((current) => ({
        ...current,
        folders: [...current.folders, folder],
      }))
      setCollapsedFolderIds((current) => {
        const next = new Set(current)
        next.delete(folder.id)
        return next
      })
      return folder
    },
    [folderConfig.folders, t]
  )

  const assignSessionToFolder = useCallback((sessionId: string, folderId: string): void => {
    setFolderConfig((current) => ({
      ...current,
      sessionFolderMap: {
        ...current.sessionFolderMap,
        [sessionId]: folderId,
      },
    }))
    setCollapsedFolderIds((current) => {
      const next = new Set(current)
      next.delete(folderId)
      return next
    })
  }, [])

  const removeSessionFromFolder = useCallback((sessionId: string): void => {
    setFolderConfig((current) => {
      const nextMap = { ...current.sessionFolderMap }
      delete nextMap[sessionId]
      return { ...current, sessionFolderMap: nextMap }
    })
  }, [])

  const moveSessionToNewFolder = useCallback(
    (sessionId: string): void => {
      const folder = createFolder()
      assignSessionToFolder(sessionId, folder.id)
      setRenamingFolderId(folder.id)
      setRenamingFolderTitle(folder.name)
    },
    [assignSessionToFolder, createFolder]
  )

  const startNewSessionInFolder = useCallback(
    (folderId: string): void => {
      const sessionId = actions.onStartNewSession()
      assignSessionToFolder(sessionId, folderId)
    },
    [actions, assignSessionToFolder]
  )

  const renameFolder = useCallback((folderId: string, name: string): void => {
    const normalizedName = name.trim()
    setFolderConfig((current) => ({
      ...current,
      folders: current.folders.map((folder) =>
        folder.id === folderId && normalizedName ? { ...folder, name: normalizedName } : folder
      ),
    }))
    setRenamingFolderId(null)
    setRenamingFolderTitle('')
  }, [])

  const deleteFolder = useCallback((folderId: string): void => {
    setFolderConfig((current) => {
      const nextMap = { ...current.sessionFolderMap }
      for (const [sessionId, assignedFolderId] of Object.entries(nextMap)) {
        if (assignedFolderId === folderId) {
          delete nextMap[sessionId]
        }
      }

      return {
        folders: current.folders.filter((folder) => folder.id !== folderId),
        sessionFolderMap: nextMap,
      }
    })
    setOpenFolderMenuId(null)
    setRenamingFolderId(null)
  }, [])

  const createAndRenameFolder = useCallback((): void => {
    const folder = createFolder()
    setRenamingFolderId(folder.id)
    setRenamingFolderTitle(folder.name)
  }, [createFolder])

  const toggleFolder = useCallback((folderId: string): void => {
    setCollapsedFolderIds((current) => {
      const next = new Set(current)
      if (next.has(folderId)) {
        next.delete(folderId)
      } else {
        next.add(folderId)
      }
      return next
    })
  }, [])

  const toggleKeyboardNavigation = useCallback((): void => {
    setKeyboardNavigationActive((active) => !active)
  }, [])

  const handleSessionListKeyDown = useCallback(
    (event: KeyboardEvent<HTMLUListElement>): void => {
      if (!keyboardNavigationActive || isEditableKeyboardTarget(event.target)) {
        return
      }

      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return
      }

      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
        return
      }

      const targetElement = event.target instanceof HTMLElement ? event.target : null
      const currentItemElement = toNullable(
        targetElement?.closest<HTMLElement>(`[${SidebarSessionKeyboardItemAttribute}]`)
      )

      if (!currentItemElement && event.target !== event.currentTarget) {
        return
      }

      event.preventDefault()
      actions.onCloseMenu()
      setOpenFolderMenuId(null)

      const currentItemId = currentItemElement?.getAttribute(SidebarSessionKeyboardItemAttribute)
      const direction = event.key === 'ArrowDown' ? 1 : -1

      focusAdjacentKeyboardItem(toNullable(currentItemId), direction)
    },
    [actions, focusAdjacentKeyboardItem, keyboardNavigationActive, setOpenFolderMenuId]
  )

  useEffect(() => {
    if (collapsed) {
      return
    }

    const handleWindowKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
        return
      }

      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) {
        return
      }

      if (
        searchOpen ||
        isPresent(renamingFolderId) ||
        isPresent(state.openMenuSessionId) ||
        isPresent(openFolderMenuId) ||
        isEditableKeyboardTarget(event.target)
      ) {
        return
      }

      const targetElement = event.target instanceof HTMLElement ? event.target : null
      const currentItemElement = toNullable(
        targetElement?.closest<HTMLElement>(`[${SidebarSessionKeyboardItemAttribute}]`)
      )
      const currentItemId = currentItemElement?.getAttribute(SidebarSessionKeyboardItemAttribute)
      const direction = event.key === 'ArrowDown' ? 1 : -1

      event.preventDefault()
      event.stopPropagation()
      actions.onCloseMenu()
      setOpenFolderMenuId(null)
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
    openFolderMenuId,
    pulseTransientKeyboardNavigation,
    renamingFolderId,
    searchOpen,
    state.openMenuSessionId,
  ])

  const renderFolder = (folder: SidebarSessionFolder, folderSessions: typeof sessions) => {
    const folderCollapsed = collapsedFolderIds.has(folder.id)
    const isRenaming = renamingFolderId === folder.id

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
            onClick={() => toggleFolder(folder.id)}
          >
            {folderCollapsed ? (
              <CaretRightIcon className={styles.sessionFolderChevronIcon} />
            ) : (
              <CaretDownIcon className={styles.sessionFolderChevronIcon} />
            )}
            <FolderSimpleIcon className={styles.sessionFolderGlyphIcon} />
            {isRenaming ? (
              <Input
                value={renamingFolderTitle}
                variant="ghost"
                size="sm"
                className={styles.sessionInput}
                autoFocus
                onChange={(event) => setRenamingFolderTitle(event.target.value)}
                onClick={(event) => event.stopPropagation()}
                onBlur={() => renameFolder(folder.id, renamingFolderTitle)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    renameFolder(folder.id, renamingFolderTitle)
                  }

                  if (event.key === 'Escape') {
                    event.preventDefault()
                    setRenamingFolderId(null)
                    setRenamingFolderTitle('')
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
              openFolderMenuId === folder.id ? styles.sessionFolderActionsOpen : ''
            }`}
          >
            <IconButton
              label={t('sidebar.newSessionInFolder')}
              size="icon-sm"
              className={styles.sessionAction}
              onClick={(event) => {
                event.stopPropagation()
                startNewSessionInFolder(folder.id)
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
                aria-expanded={openFolderMenuId === folder.id}
                onClick={(event) => {
                  event.stopPropagation()
                  actions.onCloseMenu()
                  setOpenFolderMenuId((current) => (current === folder.id ? null : folder.id))
                }}
              >
                <DotsThreeIcon className={styles.sessionActionIcon} />
              </IconButton>

              {openFolderMenuId === folder.id && (
                <div className={styles.sessionMenu} onClick={(event) => event.stopPropagation()}>
                  <IconButton
                    label={t('sidebar.renameFolder')}
                    size="icon-sm"
                    className={styles.sessionMenuItem}
                    onClick={() => {
                      setOpenFolderMenuId(null)
                      setRenamingFolderId(folder.id)
                      setRenamingFolderTitle(folder.name)
                    }}
                  >
                    <PencilSimpleIcon size={12} />
                  </IconButton>
                  <IconButton
                    label={t('sidebar.deleteFolder')}
                    variant="destructiveGhost"
                    size="icon-sm"
                    className={styles.sessionMenuItem}
                    onClick={() => deleteFolder(folder.id)}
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
                key={session.id}
                control={{
                  session,
                  folders: folderConfig.folders,
                  sessionFolderId: folder.id,
                  activeSessionId,
                  isDeleteDisabled,
                  deletingSessionId,
                  state,
                  actions,
                  onAssignSessionToFolder: assignSessionToFolder,
                  onMoveSessionToNewFolder: moveSessionToNewFolder,
                  onRemoveSessionFromFolder: removeSessionFromFolder,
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
          mode={newSessionKind}
          keyboardNavigationActive={keyboardNavigationActive}
          keyboardNavigationVisualActive={visualKeyboardNavigationActive}
          sessionsLabelId={sessionsLabelId}
          onStartNewSession={actions.onStartNewSession}
          onCreateFolder={createAndRenameFolder}
          onOpenSearch={() => setSearchOpen(true)}
          onToggleKeyboardNavigation={toggleKeyboardNavigation}
        />
      )}

      <SidebarSessionSearchDialog
        open={searchOpen}
        sessions={sessions}
        sessionKind={newSessionKind}
        activeSessionId={activeSessionId}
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
              {groupedSessions.folders.map(({ folder, sessions: folderSessions }) =>
                renderFolder(folder, folderSessions)
              )}
              {groupedSessions.ungrouped.map((session) => (
                <SidebarSessionRow
                  key={session.id}
                  control={{
                    session,
                    folders: folderConfig.folders,
                    sessionFolderId: toNullable(folderConfig.sessionFolderMap[session.id]),
                    activeSessionId,
                    isDeleteDisabled,
                    deletingSessionId,
                    state,
                    actions,
                    onAssignSessionToFolder: assignSessionToFolder,
                    onMoveSessionToNewFolder: moveSessionToNewFolder,
                    onRemoveSessionFromFolder: removeSessionFromFolder,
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
