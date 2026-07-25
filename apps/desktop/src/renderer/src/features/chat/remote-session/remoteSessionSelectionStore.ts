import { useSyncExternalStore } from 'react'
import { toNullable } from '@velaros-ai/core'

let selectedRemoteSessionId: Nullable<string> = null
const listeners = new Set<() => void>()

function emitSelectionChange(): void {
  for (const listener of listeners) listener()
}

export function selectRemoteSession(sessionId: Nullable<string>): void {
  const next = toNullable(sessionId?.trim())
  if (next === selectedRemoteSessionId) return
  selectedRemoteSessionId = next
  emitSelectionChange()
}

export function clearRemoteSessionSelection(): void {
  selectRemoteSession(null)
}

export function useSelectedRemoteSessionId(): Nullable<string> {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => selectedRemoteSessionId,
    () => null
  )
}
