import type { SelfIterationPromotionResult } from '@shared/types'

const STORAGE_KEY = 'velaros.selfIteration.hostRestartRequest.v1'
const log = Log.tag('self-iteration-host-restart')

const HOST_RESTART_PATTERNS = [
  /^src\/main\//,
  /^src\/preload\//,
  /^src\/shared\//,
  /^packages\/(?:agent-runtime|browser-runtime|browser-tools|core|memory-knowledge|model-runtime|office-tools|system-tools|workspace|workspace-tools)\/src\//,
  /^electron\.vite\.config\./,
  /^package\.json$/,
  /^bun\.lock$/,
]

export interface SelfIterationHostRestartRequest {
  version: 1
  sessionId: string
  runId: string
  reason: string
  changedFiles: string[]
  promotion: SelfIterationPromotionResult
  requestedAt: number
}

interface SelfIterationHostRestartRequestInput {
  sessionId: string
  runId: string
  promotion: SelfIterationPromotionResult
  modelRequiresRestart: boolean
  modelRestartReason?: LooseOptional<string>
  promotionReason?: LooseOptional<string>
  now?: number
}

interface SelfIterationHostRestartStorage {
  getItem: (key: string) => Nullable<string>
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

function getLocalStorage(): Nullable<SelfIterationHostRestartStorage> {
  try {
    return window.localStorage
  } catch (error) {
    log.warn('宿主重启请求无法访问 localStorage', { error })
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value != null
}

function readString(value: unknown): Nullable<string> {
  return typeof value === 'string' && value.trim() ? value : null
}

function readNumber(value: unknown): Nullable<number> {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').trim()
}

export function getSelfIterationHostRestartChangedFiles(changedFiles: string[]): string[] {
  return changedFiles
    .map(normalizePath)
    .filter((path) => HOST_RESTART_PATTERNS.some((pattern) => pattern.test(path)))
}

export function createSelfIterationHostRestartRequest(
  input: SelfIterationHostRestartRequestInput
): Nullable<SelfIterationHostRestartRequest> {
  const restartFiles = getSelfIterationHostRestartChangedFiles(input.promotion.changedFiles)
  if (!input.modelRequiresRestart && !restartFiles.length) {
    return null
  }

  const reason =
    input.modelRestartReason?.trim() ||
    (restartFiles.length
      ? `检测到需要重启宿主才能生效的改动：${restartFiles.slice(0, 4).join('、')}`
      : input.promotionReason?.trim()) ||
    '模型请求重启宿主以加载自我迭代后的改动。'

  return {
    version: 1,
    sessionId: input.sessionId,
    runId: input.runId,
    reason,
    changedFiles: restartFiles,
    promotion: input.promotion,
    requestedAt: input.now ?? Date.now(),
  }
}

export function saveSelfIterationHostRestartRequest(
  request: SelfIterationHostRestartRequest,
  storage = getLocalStorage()
): void {
  storage?.setItem(STORAGE_KEY, JSON.stringify(request))
}

export function readSelfIterationHostRestartRequest(
  storage = getLocalStorage()
): Nullable<SelfIterationHostRestartRequest> {
  if (!storage) {
    return null
  }

  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) {
      return null
    }

    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed) || parsed.version !== 1 || !isRecord(parsed.promotion)) {
      return null
    }

    const runId = readString(parsed.runId)
    const sessionId = readString(parsed.sessionId)
    const reason = readString(parsed.reason)
    const requestedAt = readNumber(parsed.requestedAt)
    const changedFiles = Array.isArray(parsed.changedFiles)
      ? parsed.changedFiles.filter((item): item is string => typeof item === 'string')
      : []

    if (!sessionId || !runId || !reason || requestedAt == null) {
      return null
    }

    return {
      version: 1,
      sessionId,
      runId,
      reason,
      changedFiles,
      promotion: parsed.promotion as unknown as SelfIterationPromotionResult,
      requestedAt,
    }
  } catch (error) {
    log.warn('宿主重启请求读取失败', { error })
    return null
  }
}

export function clearSelfIterationHostRestartRequest(
  storage = getLocalStorage()
): void {
  storage?.removeItem(STORAGE_KEY)
}
