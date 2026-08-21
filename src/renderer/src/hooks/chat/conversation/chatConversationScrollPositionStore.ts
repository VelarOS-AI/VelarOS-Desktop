import { isNull, isRecord, toNullable } from '@velaros-ai/core'
import { readNumberScalar as readNumber } from '@velaros-ai/core/utils/unknownJsonRecord'

import { createLocalStorageJsonStore, type StorageLike } from '@utils/storage'

const STORAGE_KEY = 'velaros.chat.conversation-scroll-position.v1'

interface PersistedChatConversationScrollPosition {
  version: 1
  scrollTop: number
  updatedAt: number
}

type PersistedChatConversationScrollPositionMap = Record<
  string,
  PersistedChatConversationScrollPosition
>

function normalizeScrollTop(value: unknown): number {
  const scrollTop = readNumber(value)
  if (isNull(scrollTop)) return 0

  return Math.max(0, Math.floor(scrollTop))
}

function normalizeScrollPosition(
  value: unknown
): Nullable<PersistedChatConversationScrollPosition> {
  if (!isRecord(value)) return null

  return {
    version: 1,
    scrollTop: normalizeScrollTop(value.scrollTop),
    updatedAt: normalizeScrollTop(value.updatedAt),
  }
}

function normalizeScrollPositionMap(
  value: unknown
): PersistedChatConversationScrollPositionMap {
  if (!isRecord(value)) return {}

  const next: PersistedChatConversationScrollPositionMap = {}

  for (const [sessionId, positionValue] of Object.entries(value)) {
    const normalizedSessionId = sessionId.trim()
    const position = normalizeScrollPosition(positionValue)
    if (!normalizedSessionId || !position) continue

    next[normalizedSessionId] = position
  }

  return next
}

const chatConversationScrollPositionStore =
  createLocalStorageJsonStore<PersistedChatConversationScrollPositionMap>({
    key: STORAGE_KEY,
    fallback: () => ({}),
    normalize: normalizeScrollPositionMap,
    readErrorMessage: '读取聊天会话滚动位置失败，使用空位置',
    writeErrorMessage: '写入聊天会话滚动位置失败',
  })

export function readChatConversationScrollPosition(
  sessionId: string,
  storage?: StorageLike
): Nullable<number> {
  const id = sessionId.trim()
  if (!id) return null

  return toNullable(chatConversationScrollPositionStore.read(storage)[id]?.scrollTop)
}

export function saveChatConversationScrollPosition(
  sessionId: string,
  scrollTop: number,
  storage?: StorageLike
): void {
  const id = sessionId.trim()
  if (!id) return

  chatConversationScrollPositionStore.update(
    (current) => ({
      ...current,
      [id]: {
        version: 1,
        scrollTop: normalizeScrollTop(scrollTop),
        updatedAt: Date.now(),
      },
    }),
    storage
  )
}
