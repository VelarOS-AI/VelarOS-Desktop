import { isRecord, readNumberScalar as readNumber, readStringScalar as readString } from '@utils'

import { createLocalStorageJsonStore, type StorageLike } from '@utils/storage'

export interface WorkbenchProject {
  id: string
  name: string
  rootPath: string
  createdAt: number
  lastOpenedAt: Nullable<number>
  pinned: boolean
}

const STORAGE_KEY = 'velaros.workbench.projects.v1'
const log = Log.tag('workbench-projects')

function getProjectName(rootPath: string): string {
  const normalized = rootPath.replace(/[\\/]+$/g, '')
  const name = normalized.split(/[\\/]/).findLast((value) => !!value)
  return name || rootPath
}

function createProjectId(): string {
  const randomId = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`

  return `project-${randomId}`
}

export function createWorkbenchProject(rootPath: string, now = Date.now()): WorkbenchProject {
  return {
    id: createProjectId(),
    name: getProjectName(rootPath),
    rootPath,
    createdAt: now,
    lastOpenedAt: null,
    pinned: false,
  }
}

function normalizeWorkbenchProjects(value: unknown): WorkbenchProject[] {
  if (!isArray(value)) {
    return []
  }

  return value
    .map((item): Nullable<WorkbenchProject> => {
      if (!isRecord(item)) {
        return null
      }

      const id = readString(item.id)
      const name = readString(item.name)
      const rootPath = readString(item.rootPath)
      const createdAt = readNumber(item.createdAt)
      if (!id || !name || !rootPath || !createdAt) {
        return null
      }

      return {
        id,
        name,
        rootPath,
        createdAt,
        lastOpenedAt: readNumber(item.lastOpenedAt),
        pinned: isTrue(item.pinned),
      }
    })
    .filter((project): project is WorkbenchProject => !!project)
}

const workbenchProjectsStore = createLocalStorageJsonStore<WorkbenchProject[]>({
  key: STORAGE_KEY,
  fallback: () => [],
  normalize: normalizeWorkbenchProjects,
  log,
  readErrorMessage: '读取 workbench 项目列表失败，使用空列表',
  writeErrorMessage: '写入 workbench 项目列表失败',
})

export function readWorkbenchProjects(storage?: StorageLike): WorkbenchProject[] {
  return workbenchProjectsStore.read(storage)
}

export function saveWorkbenchProjects(projects: WorkbenchProject[], storage?: StorageLike): void {
  workbenchProjectsStore.write(projects, storage)
}

export function getWorkbenchSessionId(projectId: string): string {
  return `workbench:${projectId}`
}
