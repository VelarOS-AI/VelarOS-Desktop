type StorageLike = Pick<Storage, 'getItem' | 'removeItem' | 'setItem'>

const localStorageJsonStoreLog = Log.tag('local-storage-json-store')

interface StorageLogger {
  debug?: (message: string, meta?: Record<string, unknown>) => void
  warn?: (message: string, meta?: Record<string, unknown>) => void
}

interface LocalStorageJsonStoreOptions<T> {
  key: string
  fallback: T | (() => T)
  normalize?: (value: unknown) => T
  storage?: StorageLike
  log?: StorageLogger
  readErrorLevel?: 'debug' | 'warn'
  readErrorMessage?: string
  writeErrorLevel?: 'debug' | 'warn'
  writeErrorMessage?: string
  removeErrorLevel?: 'debug' | 'warn'
  removeErrorMessage?: string
}

export interface LocalStorageJsonStore<T> {
  read: (storage?: StorageLike) => T
  write: (value: T, storage?: StorageLike) => void
  update: (updater: (current: T) => T, storage?: StorageLike) => T
  remove: (storage?: StorageLike) => void
}

function cloneFallbackValue<T>(value: T): T {
  if (!value || !isObject(value)) return value

  try {
    return structuredClone(value)
  } catch (error) {
    localStorageJsonStoreLog.warn(
      'structuredClone failed for localStorage fallback, using shallow copy',
      { error }
    )
    return isArray(value)
      ? ([...value] as T)
      : ({
          ...(value as Record<string, unknown>),
        } as T)
  }
}

function resolveFallback<T>(fallback: T | (() => T)): T {
  return isFunction(fallback) ? fallback() : cloneFallbackValue(fallback)
}

function resolveStorage(storage?: StorageLike): StorageLike {
  return storage ?? window.localStorage
}

function logStorageError(
  log: StorageLogger | undefined,
  level: 'debug' | 'warn',
  message: string | undefined,
  key: string,
  error: unknown
): void {
  if (!message) return

  log?.[level]?.(message, {
    key,
    error: String(error),
  })
}

export function createLocalStorageJsonStore<T>({
  key,
  fallback,
  normalize,
  storage,
  log,
  readErrorLevel = 'debug',
  readErrorMessage,
  writeErrorLevel = 'warn',
  writeErrorMessage,
  removeErrorLevel = 'warn',
  removeErrorMessage,
}: LocalStorageJsonStoreOptions<T>): LocalStorageJsonStore<T> {
  const read = (storageOverride?: StorageLike): T => {
    try {
      const raw = resolveStorage(storageOverride ?? storage).getItem(key)
      if (!raw) return resolveFallback(fallback)

      const parsed = JSON.parse(raw)
      return normalize ? normalize(parsed) : (parsed as T)
    } catch (error) {
      localStorageJsonStoreLog.warn(
        readErrorMessage ?? 'localStorage JSON read failed, using fallback',
        { key, error }
      )
      logStorageError(log, readErrorLevel, readErrorMessage, key, error)
      return resolveFallback(fallback)
    }
  }

  const write = (value: T, storageOverride?: StorageLike): void => {
    try {
      resolveStorage(storageOverride ?? storage).setItem(key, JSON.stringify(value))
    } catch (error) {
      localStorageJsonStoreLog.warn(
        writeErrorMessage ?? 'localStorage write failed',
        { key, error }
      )
      logStorageError(log, writeErrorLevel, writeErrorMessage, key, error)
    }
  }

  const update = (updater: (current: T) => T, storageOverride?: StorageLike): T => {
    const next = updater(read(storageOverride))
    write(next, storageOverride)
    return next
  }

  const remove = (storageOverride?: StorageLike): void => {
    try {
      resolveStorage(storageOverride ?? storage).removeItem(key)
    } catch (error) {
      localStorageJsonStoreLog.warn(
        removeErrorMessage ?? 'localStorage remove failed',
        { key, error }
      )
      logStorageError(log, removeErrorLevel, removeErrorMessage, key, error)
    }
  }

  return {
    read,
    write,
    update,
    remove,
  }
}

export const normalizeLocalStorageBooleanFlag = isTrue

export type { StorageLike }
