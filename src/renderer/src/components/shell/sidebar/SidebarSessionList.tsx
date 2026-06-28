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
  FolderOpenIcon,
  FolderSimpleIcon,
  GlobeIcon,
  HouseIcon,
  PlusIcon,
} from '@phosphor-icons/react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { TimerLease } from '@velaros/core/utils/TimerScope'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Text } from '@velaros/ui/primitives/display/Text'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'
import { Stack } from '@velaros/ui/primitives/layout/Stack'

import { useTimerScope } from '@hooks/generic'
import { useSidebarSessionBackgroundTasks } from '@hooks/shell/useSidebarSessionBackgroundTasks'
import { useI18n } from '@/i18n'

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

const SidebarFolderAddMenuRootAttribute = 'data-sidebar-folder-add-menu-root'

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
    folderGroups,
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
  const [collapsedFolderIds, setCollapsedFolderIds] = useState<ReadonlySet<string>>(new Set())
  const [openAddMenuFolderId, setOpenAddMenuFolderId] = useState<Nullable<string>>(null)
  const [keyboardNavigationActive, setKeyboardNavigationActive] = useState(false)
  const [transientKeyboardNavigationActive, setTransientKeyboardNavigationActive] = useState(false)
  const restoreKeyboardNavigationOnExpandRef = useRef(false)
  const sidebarWasCollapsedRef = useRef(collapsed)
  const keyboardNavigationWasActiveRef = useRef(false)
  const transientKeyboardNavigationTimerRef = useRef<Nullable<TimerLease>>(null)

  const memberSessionIds = useMemo(
    () => folderGroups.flatMap((group) => group.members.map((member) => member.workspaceContextId)),
    [folderGroups]
  )
  const uniqueSessionIds = useMemo(() => [...new Set(memberSessionIds)], [memberSessionIds])
  const { runningSessionIds, refresh: refreshRunningBackgroundTasks } =
    useSidebarSessionBackgroundTasks(uniqueSessionIds, { enabled: !collapsed })

  const toggleFolder = useCallback((folderId: string): void => {
    setCollapsedFolderIds((prev) => {
      const next = new Set(prev)
      if (next.has(folderId)) next.delete(folderId)
      else next.add(folderId)
      return next
    })
  }, [])

  const addWorkspaceToFolder = useCallback(
    (folderId: string, space: WorkspaceSpaceKind): void => {
      setOpenAddMenuFolderId(null)
      actions.onAddWorkspaceToFolder(folderId, space)
    },
    [actions]
  )

  useEffect(() => {
    if (!openAddMenuFolderId) return

    const handlePointerDown = (event: PointerEvent): void => {
      if (
        event.target instanceof Element &&
        event.target.closest(`[${SidebarFolderAddMenuRootAttribute}="${openAddMenuFolderId}"]`)
      )
        return

      setOpenAddMenuFolderId(null)
    }

    document.addEventListener('pointerdown', handlePointerDown, { capture: true })
    return (): void => {
      document.removeEventListener('pointerdown', handlePointerDown, { capture: true })
    }
  }, [openAddMenuFolderId])

  // 可见的键盘导航项：每个 folder 头 + （展开时）其成员行。
  const keyboardItemIds = useMemo(() => {
    const ids: string[] = []
    for (const group of folderGroups) {
      ids.push(getSidebarSessionKeyboardItemId('folder', group.folderId))
      if (collapsedFolderIds.has(group.folderId)) continue
      for (const member of group.members) {
        ids.push(getSidebarSessionKeyboardItemId('session', member.itemId))
      }
    }
    return ids
  }, [collapsedFolderIds, folderGroups])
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

  const resolveActiveKeyboardItemId = useCallback((): Nullable<string> => {
    const activeMemberItemId = folderGroups
      .find((group) => group.folderId === activeSessionId)
      ?.members.find((member) => member.workspaceContextId === activeWorkspaceContextId)?.itemId
    if (activeMemberItemId) {
      const id = getSidebarSessionKeyboardItemId('session', activeMemberItemId)
      if (keyboardItemIds.includes(id)) return id
    }
    if (activeSessionId) {
      const folderId = getSidebarSessionKeyboardItemId('folder', activeSessionId)
      if (keyboardItemIds.includes(folderId)) return folderId
    }
    return toNullable(keyboardItemIds[0])
  }, [activeSessionId, activeWorkspaceContextId, folderGroups, keyboardItemIds])

  const focusActiveKeyboardItem = useCallback((): void => {
    const nextItemId = resolveActiveKeyboardItemId()
    if (nextItemId) focusKeyboardItem(nextItemId)
  }, [focusKeyboardItem, resolveActiveKeyboardItemId])

  const focusAdjacentKeyboardItem = useCallback(
    (currentItemId: Nullable<string>, direction: 1 | -1): void => {
      if (keyboardItemIds.isEmpty) return

      const currentIndex = currentItemId ? keyboardItemIds.indexOf(currentItemId) : -1
      const fallbackIndex = keyboardItemIds.indexOf(resolveActiveKeyboardItemId() ?? '')
      const baseIndex = currentIndex >= 0 ? currentIndex : Math.max(fallbackIndex, 0)
      const nextIndex = (baseIndex + direction + keyboardItemIds.length) % keyboardItemIds.length

      focusKeyboardItem(keyboardItemIds[nextIndex])
    },
    [focusKeyboardItem, keyboardItemIds, resolveActiveKeyboardItemId]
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

  const renderFolderGroup = (group: (typeof folderGroups)[number]): ReactElement => {
    const folderCollapsed = collapsedFolderIds.has(group.folderId)
    const folderTitle =
      group.title.trim() || (group.kind === 'dev' ? t('sidebar.newDevSession') : t('sidebar.newChat'))
    const folderHasActiveMember = group.folderId === activeSessionId

    return (
      <li key={group.folderId} className={styles.sessionFolderGroup}>
        <div className={styles.sessionFolderHeader}>
          <Button
            {...{
              [SidebarSessionKeyboardItemAttribute]: getSidebarSessionKeyboardItemId(
                'folder',
                group.folderId
              ),
            }}
            variant="ghost"
            size="sm"
            className={styles.sessionFolderMain}
            aria-expanded={!folderCollapsed}
            data-active={optionalWhen(folderHasActiveMember, 'true')}
            onClick={() => toggleFolder(group.folderId)}
          >
            {folderCollapsed ? (
              <CaretRightIcon className={styles.sessionFolderChevronIcon} />
            ) : (
              <CaretDownIcon className={styles.sessionFolderChevronIcon} />
            )}
            <FolderSimpleIcon className={styles.sessionFolderGlyphIcon} />
            <Text className={styles.sessionFolderTitle} truncate>
              {folderTitle}
            </Text>
            <span className={styles.sessionFolderCount}>{group.members.length}</span>
          </Button>

          <div
            {...{ [SidebarFolderAddMenuRootAttribute]: group.folderId }}
            className={`${styles.sessionActions} ${styles.sessionFolderActions} ${
              openAddMenuFolderId === group.folderId ? styles.sessionFolderActionsOpen : ''
            } ${styles.sessionMenuRoot}`}
          >
            <IconButton
              label={t('sidebar.addWorkspaceToFolder')}
              size="icon-sm"
              className={styles.sessionAction}
              aria-expanded={openAddMenuFolderId === group.folderId}
              onClick={(event) => {
                event.stopPropagation()
                setOpenAddMenuFolderId((current) =>
                  current === group.folderId ? null : group.folderId
                )
              }}
            >
              <PlusIcon className={styles.sessionActionIcon} />
            </IconButton>

            {openAddMenuFolderId === group.folderId && (
              <div className={styles.sessionMenu} onClick={(event) => event.stopPropagation()}>
                <Button
                  variant="ghost"
                  size="sm"
                  className={styles.sessionFolderSubmenuItem}
                  onClick={() => addWorkspaceToFolder(group.folderId, WorkspaceSpaceKind.System)}
                >
                  <HouseIcon size={13} />
                  <Text className={styles.sessionFolderSubmenuLabel} truncate>
                    {t('workspace.systemRoot')}
                  </Text>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className={styles.sessionFolderSubmenuItem}
                  onClick={() => addWorkspaceToFolder(group.folderId, WorkspaceSpaceKind.Project)}
                >
                  <FolderOpenIcon size={13} />
                  <Text className={styles.sessionFolderSubmenuLabel} truncate>
                    {t('workspace.projectRoot')}
                  </Text>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className={styles.sessionFolderSubmenuItem}
                  onClick={() => addWorkspaceToFolder(group.folderId, WorkspaceSpaceKind.Browser)}
                >
                  <GlobeIcon size={13} />
                  <Text className={styles.sessionFolderSubmenuLabel} truncate>
                    {t('workspace.browserSite')}
                  </Text>
                </Button>
              </div>
            )}
          </div>
        </div>

        {!folderCollapsed && !group.members.isEmpty ? (
          <ul className={styles.sessionFolderList}>
            {group.members.map((member) => (
              <SidebarSessionRow
                key={member.itemId}
                control={{
                  session: member,
                  activeSessionId,
                  activeWorkspaceContextId,
                  isDeleteDisabled,
                  deletingSessionId,
                  hasRunningBackgroundTasks: runningSessionIds.has(member.workspaceContextId),
                  onRefreshRunningBackgroundTasks: () => {
                    void refreshRunningBackgroundTasks()
                  },
                  state,
                  actions,
                }}
              />
            ))}
          </ul>
        ) : null}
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
              {folderGroups.map((group) => renderFolderGroup(group))}
            </ul>
          </Stack>
        )}
      </ScrollArea>
    </>
  )
}
