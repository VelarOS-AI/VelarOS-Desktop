export interface SidebarSessionFolder {
  id: string
  name: string
  sortOrder: number
  createdAt: number
}

export interface SidebarSessionFolderConfig {
  folders: SidebarSessionFolder[]
  sessionFolderMap: Record<string, string>
}

const SidebarSessionFolderConfigStorageKey = 'velaros.sidebar.sessionFolders.v1'

const EmptySidebarSessionFolderConfig: SidebarSessionFolderConfig = {
  folders: [],
  sessionFolderMap: {},
}

function createFolderId(): string {
  return `session-folder-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}`}`
}

function readFolderEntry(value: unknown): Nullable<SidebarSessionFolder> {
  if (!value || !isObject(value)) {
    return null
  }

  const record = value as Record<string, unknown>
  if (!isNonBlankString(record.id) || !isString(record.name)) {
    return null
  }

  return {
    id: record.id.trim(),
    name: record.name.trim(),
    sortOrder: isNumber(record.sortOrder) ? record.sortOrder : 0,
    createdAt: isNumber(record.createdAt) ? record.createdAt : Date.now(),
  }
}

export function normalizeSidebarSessionFolderConfig(
  value: unknown,
  validSessionIds?: ReadonlySet<string>
): SidebarSessionFolderConfig {
  if (!value || !isObject(value)) {
    return EmptySidebarSessionFolderConfig
  }

  const record = value as Record<string, unknown>
  const folders = (isArray(record.folders) ? record.folders : [])
    .map(readFolderEntry)
    .filter((folder): folder is SidebarSessionFolder => !!folder)
    .sort((left, right) => left.sortOrder - right.sortOrder || left.createdAt - right.createdAt)

  const folderIds = new Set(folders.map((folder) => folder.id))
  const rawMap = record.sessionFolderMap
  const sessionFolderMap: Record<string, string> = {}
  if (rawMap && isObject(rawMap)) {
    for (const [sessionId, folderId] of Object.entries(rawMap)) {
      if (
        isNonBlankString(sessionId) &&
        isNonBlankString(folderId) &&
        folderIds.has(folderId) &&
        (!validSessionIds || validSessionIds.has(sessionId))
      ) {
        sessionFolderMap[sessionId] = folderId
      }
    }
  }

  return { folders, sessionFolderMap }
}

export function loadSidebarSessionFolderConfig(): SidebarSessionFolderConfig {
  if (typeof window === 'undefined') {
    return EmptySidebarSessionFolderConfig
  }

  try {
    const raw = window.localStorage.getItem(SidebarSessionFolderConfigStorageKey)
    return normalizeSidebarSessionFolderConfig(raw ? JSON.parse(raw) : null)
  } catch (error) {
    Log.tag('sidebar-session-folders').warn('failed to load session folder config', { error })
    return EmptySidebarSessionFolderConfig
  }
}

export function saveSidebarSessionFolderConfig(config: SidebarSessionFolderConfig): void {
  if (typeof window === 'undefined') {
    return
  }

  try {
    window.localStorage.setItem(SidebarSessionFolderConfigStorageKey, JSON.stringify(config))
  } catch (error) {
    Log.tag('sidebar-session-folders').warn('failed to save session folder config', { error })
  }
}

export function createSidebarSessionFolder(name: string, folders: SidebarSessionFolder[]) {
  const maxOrder = folders.reduce((max, folder) => Math.max(max, folder.sortOrder), 0)

  return {
    id: createFolderId(),
    name: name.trim() || 'New Folder',
    sortOrder: maxOrder + 1,
    createdAt: Date.now(),
  } satisfies SidebarSessionFolder
}
