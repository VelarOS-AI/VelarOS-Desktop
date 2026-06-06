import { useCallback, useEffect, useMemo, useState } from 'react'

import {
  createSidebarSessionFolder,
  loadSidebarSessionFolderConfig,
  normalizeSidebarSessionFolderConfig,
  saveSidebarSessionFolderConfig,
  type SidebarSessionFolder,
  type SidebarSessionFolderConfig,
} from '@components/shell/sidebar/sidebarSessionFolders'
import { useI18n } from '@/i18n'

function sameFolderConfig(
  left: SidebarSessionFolderConfig,
  right: SidebarSessionFolderConfig
): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

export interface SidebarSessionFoldersSession {
  id: string
}

export interface UseSidebarSessionFoldersParams<TSession extends SidebarSessionFoldersSession> {
  sessions: readonly TSession[]
  knownSessionIds: readonly string[]
  activeSessionId: string
  onStartNewSession: () => string
}

interface SidebarSessionFoldersGroupedSessions<TSession extends SidebarSessionFoldersSession> {
  folders: Array<{ folder: SidebarSessionFolder; sessions: TSession[] }>
  ungrouped: TSession[]
}

export interface SidebarSessionFoldersState<TSession extends SidebarSessionFoldersSession> {
  folderConfig: SidebarSessionFolderConfig
  folders: SidebarSessionFolder[]
  collapsedFolderIds: Set<string>
  renamingFolderId: Nullable<string>
  renamingFolderTitle: string
  openFolderMenuId: Nullable<string>
  groupedSessions: SidebarSessionFoldersGroupedSessions<TSession>
}

export interface SidebarSessionFoldersActions {
  setRenamingFolderTitle: (title: string) => void
  setOpenFolderMenuId: (folderId: Nullable<string>) => void
  createFolder: (name?: string) => SidebarSessionFolder
  assignSessionToFolder: (sessionId: string, folderId: string) => void
  removeSessionFromFolder: (sessionId: string) => void
  moveSessionToNewFolder: (sessionId: string) => void
  startNewSessionInFolder: (folderId: string) => void
  renameFolder: (folderId: string, name: string) => void
  deleteFolder: (folderId: string) => void
  createAndRenameFolder: () => void
  toggleFolder: (folderId: string) => void
  beginRenamingFolder: (folderId: string, title: string) => void
  cancelRenamingFolder: () => void
}

export interface UseSidebarSessionFoldersResult<TSession extends SidebarSessionFoldersSession> {
  state: SidebarSessionFoldersState<TSession>
  actions: SidebarSessionFoldersActions
}

export function useSidebarSessionFolders<TSession extends SidebarSessionFoldersSession>({
  sessions,
  knownSessionIds,
  activeSessionId,
  onStartNewSession,
}: UseSidebarSessionFoldersParams<TSession>): UseSidebarSessionFoldersResult<TSession> {
  const { t } = useI18n()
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
    const grouped = new Map<string, TSession[]>()
    const ungrouped: TSession[] = []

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
    const validSessionIds = new Set(knownSessionIds)
    setFolderConfig((current) => {
      const next = normalizeSidebarSessionFolderConfig(current, validSessionIds)
      return sameFolderConfig(current, next) ? current : next
    })
  }, [knownSessionIds])

  useEffect(() => {
    saveSidebarSessionFolderConfig(folderConfig)
  }, [folderConfig])

  useEffect(() => {
    const activeFolderId = folderConfig.sessionFolderMap[activeSessionId]
    if (!activeFolderId) return

    setCollapsedFolderIds((current) => {
      if (!current.has(activeFolderId)) return current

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
      const sessionId = onStartNewSession()
      assignSessionToFolder(sessionId, folderId)
    },
    [assignSessionToFolder, onStartNewSession]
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

  const beginRenamingFolder = useCallback((folderId: string, title: string): void => {
    setRenamingFolderId(folderId)
    setRenamingFolderTitle(title)
  }, [])

  const cancelRenamingFolder = useCallback((): void => {
    setRenamingFolderId(null)
    setRenamingFolderTitle('')
  }, [])

  return {
    state: {
      folderConfig,
      folders: folderConfig.folders,
      collapsedFolderIds,
      renamingFolderId,
      renamingFolderTitle,
      openFolderMenuId,
      groupedSessions,
    },
    actions: {
      setRenamingFolderTitle,
      setOpenFolderMenuId,
      createFolder,
      assignSessionToFolder,
      removeSessionFromFolder,
      moveSessionToNewFolder,
      startNewSessionInFolder,
      renameFolder,
      deleteFolder,
      createAndRenameFolder,
      toggleFolder,
      beginRenamingFolder,
      cancelRenamingFolder,
    },
  }
}
