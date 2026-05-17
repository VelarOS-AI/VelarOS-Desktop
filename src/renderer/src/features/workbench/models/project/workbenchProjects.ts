export interface WorkbenchProject {
  id: string
  name: string
  rootPath: string
  createdAt: number
  lastOpenedAt: Nullable<number>
  pinned: boolean
}

const STORAGE_KEY = 'velaros.workbench.projects.v1'
const log = typeof Log === 'undefined' ? null : Log.tag('workbench-projects')

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value != null
}

function readString(value: unknown): Nullable<string> {
  return typeof value === 'string' && value.trim() ? value : null
}

function readNumber(value: unknown): Nullable<number> {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function getProjectName(rootPath: string): string {
  const normalized = rootPath.replace(/[\\/]+$/g, '')
  const name = normalized.split(/[\\/]/).findLast((value) => !!value)
  return name || rootPath
}

function createProjectId(): string {
  const randomId =
    crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`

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

export function readWorkbenchProjects(storage = window.localStorage): WorkbenchProject[] {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) {
      return []
    }

    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) {
      return []
    }

    return parsed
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
          pinned: item.pinned === true,
        }
      })
      .filter((project): project is WorkbenchProject => !!project)
  } catch (error) {
    log?.debug('读取 workbench 项目列表失败，使用空列表', {
      error: String(error),
    })
    return []
  }
}

export function saveWorkbenchProjects(
  projects: WorkbenchProject[],
  storage = window.localStorage
): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(projects))
}

export function getWorkbenchSessionId(projectId: string): string {
  return `workbench:${projectId}`
}
