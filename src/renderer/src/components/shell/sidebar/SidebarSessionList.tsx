import { type ReactElement, useCallback, useEffect, useId, useMemo, useState } from 'react'
import {
  CaretDownIcon,
  CaretRightIcon,
  DotsThreeIcon,
  FolderSimpleIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
} from '@phosphor-icons/react'

import { Button, IconButton, Input, ScrollArea, Stack, Text } from '@velaros/ui-foundation'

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
import type { SidebarSessionListControl } from './sidebarSessionList.shared'
import { SidebarSessionRow } from './SidebarSessionRow'
import { SidebarSessionSearchDialog } from './SidebarSessionSearchDialog'

import styles from '@/styles/components/shell/Sidebar.module.css'

interface SidebarSessionListProps {
  control: SidebarSessionListControl
}

const SidebarSessionFolderMenuRootAttribute = 'data-sidebar-session-folder-menu-root'

function sameFolderConfig(
  left: SidebarSessionFolderConfig,
  right: SidebarSessionFolderConfig
): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

export function SidebarSessionList({ control }: SidebarSessionListProps): ReactElement {
  const { t } = useI18n()
  const {
    collapsed,
    sessions,
    newSessionKind,
    activeSessionId,
    isDeleteDisabled,
    deletingSessionId,
    state,
    actions,
  } = control

  const sessionsLabelId = useId()
  const [searchOpen, setSearchOpen] = useState(false)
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

  useEffect(() => {
    const validSessionIds = new Set(sessions.map((session) => session.id))
    setFolderConfig((current) => {
      const next = normalizeSidebarSessionFolderConfig(current, validSessionIds)
      return sameFolderConfig(current, next) ? current : next
    })
  }, [sessions])

  useEffect(() => {
    saveSidebarSessionFolderConfig(folderConfig)
  }, [folderConfig])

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

  const renderFolder = (folder: SidebarSessionFolder, folderSessions: typeof sessions) => {
    const folderCollapsed = collapsedFolderIds.has(folder.id)
    const isRenaming = renamingFolderId === folder.id

    return (
      <li key={folder.id} className={styles.sessionFolderGroup}>
        <div className={styles.sessionFolderHeader}>
          <Button
            variant="ghost"
            size="sm"
            className={styles.sessionFolderMain}
            onClick={() => toggleFolder(folder.id)}
          >
            {folderCollapsed ? (
              <CaretRightIcon size={12} weight="bold" />
            ) : (
              <CaretDownIcon size={12} weight="bold" />
            )}
            <FolderSimpleIcon size={14} />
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

          <div className={styles.sessionActions}>
            <IconButton
              label={t('sidebar.newSessionInFolder')}
              size="icon-sm"
              className={styles.sessionAction}
              onClick={(event) => {
                event.stopPropagation()
                startNewSessionInFolder(folder.id)
              }}
            >
              <PlusIcon size={12} />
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
                <DotsThreeIcon size={14} weight="bold" />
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
          sessionsLabelId={sessionsLabelId}
          onStartNewSession={actions.onStartNewSession}
          onCreateFolder={createAndRenameFolder}
          onOpenSearch={() => setSearchOpen(true)}
        />
      )}

      <SidebarSessionSearchDialog
        open={searchOpen}
        sessions={sessions}
        activeSessionId={activeSessionId}
        onOpenChange={setSearchOpen}
        onNavigateChat={actions.onNavigateChat}
        onNavigateDev={actions.onNavigateDev}
        onSelectSession={actions.onSelectSession}
      />

      <ScrollArea className={styles.body}>
        {!collapsed && (
          <Stack asChild gap="xs">
            <ul className={styles.sessionList} aria-labelledby={sessionsLabelId}>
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
