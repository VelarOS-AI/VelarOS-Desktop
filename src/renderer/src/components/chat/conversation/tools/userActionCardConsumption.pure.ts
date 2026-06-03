import type { UserActionCard, UserActionCardAction } from '@shared/types'
import { createLocalStorageJsonStore, normalizeLocalStorageBooleanFlag } from '@utils/storage'

const CompletedActionStoragePrefix = 'velaros:user-action-card-completed:'
const ConsumedCardStoragePrefix = 'velaros:user-action-card-consumed:'

const completedActionKeys = new Set<string>()
const consumedCardKeys = new Set<string>()
const log = Log.tag('UserActionCard')

export function shouldDisableAfterCompletion(
  card: Pick<UserActionCard, 'blocking'>,
  action: UserActionCardAction
): boolean {
  return card.blocking || !!action.disableAfterClick
}

export function buildActionCompletionKey(
  sessionId: string,
  cardId: string,
  action: UserActionCardAction,
  index: number
): string {
  return `${sessionId}:${cardId}:${index}:${action.kind}:${action.label}`
}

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
  if (completedActionKeys.has(key)) {
    return true
  }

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

export function isUserActionCardConsumed(
  sessionId: string,
  card: Pick<UserActionCard, 'id' | 'actions' | 'blocking'>
): boolean {
  const cardKey = buildCardConsumptionKey(sessionId, card.id)
  if (consumedCardKeys.has(cardKey) || readStorageFlag(ConsumedCardStoragePrefix, cardKey)) {
    return true
  }

  const actions = card.actions ?? []
  for (let index = 0; index < actions.length; index += 1) {
    const action = actions[index]
    if (!action || !shouldDisableAfterCompletion(card, action)) {
      continue
    }
    if (isActionCompleted(buildActionCompletionKey(sessionId, card.id, action, index))) {
      return true
    }
  }

  return false
}
