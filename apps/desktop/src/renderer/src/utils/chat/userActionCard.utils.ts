import {
  buildActionCompletionKey,
  shouldDisableAfterCompletion,
} from '@velaros-ai/conversation-ui'
import type { UserActionCard } from '@velaros-ai/conversation-ui/contracts'
import { Log } from '@velaros-ai/core'

import { createLocalStorageJsonStore, normalizeLocalStorageBooleanFlag } from '@utils/storage'

/**
 * user-action 卡的**有状态半壁**——localStorage 消费/完成/超时标记（跨会话持久）。
 * 纯呈现谓词（图标/语气/完成键/展示策略）已随 cards 原子入 `@velaros-ai/conversation-ui`
 * （`userActionCardPresentation`），本文件的 `isUserActionCardConsumed` 回引其 `shouldDisableAfterCompletion`
 * + `buildActionCompletionKey`（单源）。
 */

const CompletedActionStoragePrefix = 'velaros:user-action-card-completed:'
const ConsumedCardStoragePrefix = 'velaros:user-action-card-consumed:'
const TimedOutCardStoragePrefix = 'velaros:user-action-card-timeout:'

const completedActionKeys = new Set<string>()
const consumedCardKeys = new Set<string>()
const timedOutCardKeys = new Set<string>()
const log = Log.tag('UserActionCard')

function buildCardConsumptionKey(sessionId: string, cardId: string): string {
  return `${sessionId}:${cardId}`
}

function readStorageFlag(prefix: string, key: string): boolean {
  return createLocalStorageJsonStore<boolean>({
    key: `${prefix}${key}`,
    fallback: false,
    normalize: normalizeLocalStorageBooleanFlag,
  }).read()
}

function writeStorageFlag(prefix: string, key: string): void {
  createLocalStorageJsonStore<boolean>({
    key: `${prefix}${key}`,
    fallback: false,
    normalize: normalizeLocalStorageBooleanFlag,
    log,
    writeErrorLevel: 'debug',
    writeErrorMessage: '写入动作卡消费状态失败，仅保留内存状态',
  }).write(true)
}

export function isActionCompleted(key: string): boolean {
  if (completedActionKeys.has(key)) return true

  return readStorageFlag(CompletedActionStoragePrefix, key)
}

export function markActionCompleted(key: string): void {
  completedActionKeys.add(key)
  writeStorageFlag(CompletedActionStoragePrefix, key)
}

export function markUserActionCardConsumed(sessionId: string, cardId: string): void {
  const key = buildCardConsumptionKey(sessionId, cardId)
  consumedCardKeys.add(key)
  writeStorageFlag(ConsumedCardStoragePrefix, key)
}

export function markUserActionCardTimedOut(sessionId: string, cardId: string): void {
  const key = buildCardConsumptionKey(sessionId, cardId)
  timedOutCardKeys.add(key)
  writeStorageFlag(TimedOutCardStoragePrefix, key)
}

export function isUserActionCardTimedOut(sessionId: string, cardId: string): boolean {
  const cardKey = buildCardConsumptionKey(sessionId, cardId)
  return timedOutCardKeys.has(cardKey) || readStorageFlag(TimedOutCardStoragePrefix, cardKey)
}

export function isUserActionCardConsumed(
  sessionId: string,
  card: Pick<UserActionCard, 'id' | 'actions' | 'blocking'>
): boolean {
  const cardKey = buildCardConsumptionKey(sessionId, card.id)
  if (consumedCardKeys.has(cardKey) || readStorageFlag(ConsumedCardStoragePrefix, cardKey))
    return true

  const actions = card.actions ?? []
  for (let index = 0; index < actions.length; index += 1) {
    const action = actions[index]
    if (!action || !shouldDisableAfterCompletion(card, action)) {
      continue
    }
    if (isActionCompleted(buildActionCompletionKey(sessionId, card.id, action, index))) return true
  }

  return false
}
