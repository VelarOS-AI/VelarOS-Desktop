import { isFiniteNumber, toNullable } from '@velaros-ai/velaros/core'

const FeatureActivatedAtStorageKey = 'velaros:sidebar-run-indicators:activated-at:v1'
const ViewedIndicatorStorageKeyPrefix = 'velaros:sidebar-run-indicators:viewed:v1:'

let fallbackFeatureActivatedAt: Nullable<number> = null
const fallbackViewedIndicatorKeys = new Map<string, string>()

function getLocalStorage(): Nullable<Storage> {
  try {
    return localStorage
  } catch {
    // arch-guard:silent-catch-ok localStorage 受限环境不可用按缺席处理
    return null
  }
}

export function readSidebarRunIndicatorFeatureActivatedAt(now = Date.now()): number {
  if (isFiniteNumber(fallbackFeatureActivatedAt)) return fallbackFeatureActivatedAt

  const storage = getLocalStorage()
  let storedValue: Nullable<string> = null
  try {
    storedValue = toNullable(storage?.getItem(FeatureActivatedAtStorageKey))
  } catch {
    // arch-guard:silent-catch-ok localStorage 不可读时使用当前时间作为启用基线。
  }
  const parsedValue = storedValue ? Number.parseInt(storedValue, 10) : Number.NaN
  const activatedAt = Number.isFinite(parsedValue) ? parsedValue : now
  fallbackFeatureActivatedAt = activatedAt

  if (!Number.isFinite(parsedValue)) {
    try {
      storage?.setItem(FeatureActivatedAtStorageKey, String(activatedAt))
    } catch {
      // arch-guard:silent-catch-ok localStorage 不可写时继续使用进程内回退值。
    }
  }

  return activatedAt
}

export function readSidebarRunIndicatorViewedKey(memberSessionId: string): Nullable<string> {
  const fallbackValue = fallbackViewedIndicatorKeys.get(memberSessionId)
  if (fallbackValue) return fallbackValue

  try {
    return toNullable(
      getLocalStorage()?.getItem(`${ViewedIndicatorStorageKeyPrefix}${memberSessionId}`)
    )
  } catch {
    // arch-guard:silent-catch-ok localStorage 读失败按未读过处理，进程内 Map 兜底
    return null
  }
}

export function writeSidebarRunIndicatorViewedKey(
  memberSessionId: string,
  indicatorKey: string
): void {
  fallbackViewedIndicatorKeys.set(memberSessionId, indicatorKey)

  try {
    getLocalStorage()?.setItem(`${ViewedIndicatorStorageKeyPrefix}${memberSessionId}`, indicatorKey)
  } catch {
    // arch-guard:silent-catch-ok localStorage 不可写时进程内 Map 仍保证本次使用期间不会重新出现。
  }
}
