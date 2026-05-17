export interface WorkbenchCommandHistoryItem {
  command: string
  lastRunAt: number
  lastSuccess: boolean
  durationMs: number
  exitCode: number | null
}

const STORAGE_KEY = 'velaros.workbench.command-history.v1'
const MAX_HISTORY_ITEMS = 8
const log = typeof Log === 'undefined' ? null : Log.tag('workbench-command-history')

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readCommandHistoryMap(
  storage = window.localStorage
): Record<string, WorkbenchCommandHistoryItem[]> {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) {
      return {}
    }

    const parsed = JSON.parse(raw) as unknown
    if (!isRecord(parsed)) {
      return {}
    }

    const result: Record<string, WorkbenchCommandHistoryItem[]> = {}
    for (const [projectId, value] of Object.entries(parsed)) {
      if (!Array.isArray(value)) {
        continue
      }

      const items = value
        .map((item): WorkbenchCommandHistoryItem | null => {
          if (!isRecord(item)) {
            return null
          }

          const command = typeof item.command === 'string' ? item.command.trim() : ''
          const lastRunAt = readNumber(item.lastRunAt)
          const durationMs = readNumber(item.durationMs)
          const exitCode =
            item.exitCode === null || typeof item.exitCode === 'number' ? item.exitCode : null
          if (!command || !lastRunAt || durationMs === null) {
            return null
          }

          return {
            command,
            lastRunAt,
            lastSuccess: item.lastSuccess === true,
            durationMs,
            exitCode,
          }
        })
        .filter((item): item is WorkbenchCommandHistoryItem => !!item)
        .slice(0, MAX_HISTORY_ITEMS)

      if (items.length) {
        result[projectId] = items
      }
    }

    return result
  } catch (error) {
    log?.debug('读取 workbench 命令历史失败，使用空历史', {
      error: String(error),
    })
    return {}
  }
}

function writeCommandHistoryMap(
  map: Record<string, WorkbenchCommandHistoryItem[]>,
  storage = window.localStorage
): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(map))
}

export function readWorkbenchCommandHistory(
  projectId: string,
  storage = window.localStorage
): WorkbenchCommandHistoryItem[] {
  return readCommandHistoryMap(storage)[projectId] ?? []
}

export function saveWorkbenchCommandHistory(
  projectId: string,
  items: WorkbenchCommandHistoryItem[],
  storage = window.localStorage
): void {
  const map = readCommandHistoryMap(storage)
  map[projectId] = items.slice(0, MAX_HISTORY_ITEMS)
  writeCommandHistoryMap(map, storage)
}

export function upsertWorkbenchCommandHistory(
  projectId: string,
  item: WorkbenchCommandHistoryItem,
  storage = window.localStorage
): WorkbenchCommandHistoryItem[] {
  const current = readWorkbenchCommandHistory(projectId, storage)
  const next = [
    item,
    ...current.filter((candidate) => candidate.command !== item.command),
  ].slice(0, MAX_HISTORY_ITEMS)
  saveWorkbenchCommandHistory(projectId, next, storage)
  return next
}
