import { isNull, Log } from '@velaros-ai/velaros/core'
type StorageLike = Pick<Storage, 'getItem' | 'removeItem' | 'setItem'>
const log = Log.tag('local-storage-json-store')

interface LocalStorageJsonStoreOptions<T> {
  key: string
  fallback: () => T
  normalize: (value: unknown) => T
}
interface LocalStorageJsonStore<T> {
  read: (storage?: StorageLike) => T
  write: (value: T, storage?: StorageLike) => void
  update: (updater: (current: T) => T, storage?: StorageLike) => T
  remove: (storage?: StorageLike) => void
}

export function createLocalStorageJsonStore<T>({
  key,
  fallback,
  normalize,
}: LocalStorageJsonStoreOptions<T>): LocalStorageJsonStore<T> {
  const read = (storage?: StorageLike): T => {
    try {
      const raw = (storage ?? window.localStorage).getItem(key)
      return isNull(raw) ? fallback() : normalize(JSON.parse(raw))
    } catch (error) {
      log.warn('localStorage JSON read failed', { key, error })
      return fallback()
    }
  }
  const write = (value: T, storage?: StorageLike): void => {
    try {
      ;(storage ?? window.localStorage).setItem(key, JSON.stringify(value))
    } catch (error) {
      log.warn('localStorage write failed', { key, error })
    }
  }
  const remove = (storage?: StorageLike): void => {
    try {
      ;(storage ?? window.localStorage).removeItem(key)
    } catch (error) {
      log.warn('localStorage remove failed', { key, error })
    }
  }
  return {
    read,
    write,
    remove,
    update(updater, storage) {
      const next = updater(read(storage))
      write(next, storage)
      return next
    },
  }
}
export type { StorageLike }
