import { Log } from '@velaros/core'
import type { UserActionCard, UserActionCardAction, UserActionCardIcon } from '@velaros/core/types'

import { createLocalStorageJsonStore, normalizeLocalStorageBooleanFlag } from '@utils/storage'

/** 历史消息里已消费用户动作卡的展示策略（仅代码内切换，无设置项）。 */
export type ConsumedUserActionCardDisplayMode = 'hide' | 'disable'

/**
 * 已消费卡片：`'hide'` 不渲染；`'disable'` 保留灰显且不可操作。
 * 开发/调试时改此常量即可，勿接入 RendererPreferences。
 */
export const consumedUserActionCardDisplayMode: ConsumedUserActionCardDisplayMode = 'hide'

export type UserActionCardVisualIcon = UserActionCardIcon | 'input'

const PATH_HINT_PATTERN = /路径|path|workspace|工作区|项目|目录|folder|repository|repo|root/i

const CARD_ICON_CLASS: Record<UserActionCardVisualIcon, string> = {
  info: 'cardIconInfo',
  warning: 'cardIconWarning',
  success: 'cardIconSuccess',
  danger: 'cardIconDanger',
  plugin: 'cardIconPlugin',
  plan: 'cardIconPlan',
  target: 'cardIconTarget',
  tool: 'cardIconTool',
  workspace: 'cardIconWorkspace',
  memory: 'cardIconMemory',
  input: 'cardIconInput',
}

const CompletedActionStoragePrefix = 'velaros:user-action-card-completed:'
const ConsumedCardStoragePrefix = 'velaros:user-action-card-consumed:'
const TimedOutCardStoragePrefix = 'velaros:user-action-card-timeout:'

const completedActionKeys = new Set<string>()
const consumedCardKeys = new Set<string>()
const timedOutCardKeys = new Set<string>()
const log = Log.tag('UserActionCard')

function primaryAction(card: Pick<UserActionCard, 'actions'>): UserActionCardAction | undefined {
  return card.actions[0]
}

function textHints(card: Pick<UserActionCard, 'title' | 'description'>): string {
  return `${card.title}\n${card.description}`
}

function looksLikePathRequest(card: Pick<UserActionCard, 'title' | 'description'>): boolean {
  return PATH_HINT_PATTERN.test(textHints(card))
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

export function cardHasRejectAction(
  entries: ReadonlyArray<{ action: UserActionCardAction }>
): boolean {
  return entries.some((entry) => entry.action.kind === 'reject')
}

export function shouldHideConsumedUserActionCard(consumed: boolean, timedOut = false): boolean {
  return consumed && !timedOut && consumedUserActionCardDisplayMode === 'hide'
}

export function shouldForceDisableConsumedUserActionCard(consumed: boolean, timedOut = false): boolean {
  return timedOut || (consumed && consumedUserActionCardDisplayMode === 'disable')
}

/** 根据卡片语义与主操作推断左侧展示图标，避免模型一律填 workspace/info。 */
export function resolveUserActionCardVisualIcon(
  card: Pick<UserActionCard, 'icon' | 'actions' | 'title' | 'description'>
): UserActionCardVisualIcon {
  const explicit = card.icon
  if (explicit && explicit !== 'info') return explicit

  const action = primaryAction(card)
  if (!action) return explicit ?? 'info'

  switch (action.kind) {
    case 'enable_prompt_features':
      return 'plugin'
    case 'submit_form':
      return 'tool'
    case 'reject':
      return 'danger'
    case 'acknowledge':
      return 'success'
    case 'submit_input':
      return looksLikePathRequest(card) ? 'workspace' : 'input'
    default:
      return explicit ?? 'info'
  }
}

export function userActionCardVisualIconClassName(icon: UserActionCardVisualIcon): string {
  return CARD_ICON_CLASS[icon]
}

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
