import { isArray, isBlank, isFiniteNumber, isObject, isString } from '@velaros-ai/velaros/core'

import { createLocalStorageJsonStore, type StorageLike } from '@/utils/localStorageStore'

const STORAGE_KEY = 'velaros.sidebar.session-folder-collapse.v1'

interface SidebarFolderCollapseState {
  version: 1
  collapsedFolderIds: string[]
  updatedAt: number
}

function normalizeFolderIds(value: unknown): string[] {
  if (!isArray(value)) return []

  return Array.from(
    new Set(
      value
        .filter(isString)
        .map((id) => id.trim())
        .filter((id) => !isBlank(id))
    )
  )
}

function normalizeState(value: unknown): SidebarFolderCollapseState {
  if (!isObject(value))
    return {
      version: 1,
      collapsedFolderIds: [],
      updatedAt: 0,
    }

  const record = value as Partial<SidebarFolderCollapseState>

  return {
    version: 1,
    collapsedFolderIds: normalizeFolderIds(record.collapsedFolderIds),
    updatedAt: isFiniteNumber(record.updatedAt) ? Math.max(0, Math.floor(record.updatedAt)) : 0,
  }
}

const sidebarFolderCollapseStore = createLocalStorageJsonStore<SidebarFolderCollapseState>({
  key: STORAGE_KEY,
  fallback: () => ({
    version: 1,
    collapsedFolderIds: [],
    updatedAt: 0,
  }),
  normalize: normalizeState,
  readErrorMessage: '读取侧边栏文件夹折叠状态失败，使用默认展开状态',
  writeErrorMessage: '写入侧边栏文件夹折叠状态失败',
})

export function readCollapsedSidebarFolderIds(storage?: StorageLike): ReadonlySet<string> {
  return new Set(sidebarFolderCollapseStore.read(storage).collapsedFolderIds)
}

export function saveCollapsedSidebarFolderIds(
  folderIds: Iterable<string>,
  storage?: StorageLike
): ReadonlySet<string> {
  const collapsedFolderIds = normalizeFolderIds([...folderIds])
  sidebarFolderCollapseStore.write(
    {
      version: 1,
      collapsedFolderIds,
      updatedAt: Date.now(),
    },
    storage
  )

  return new Set(collapsedFolderIds)
}
