import type { UserActionCardResult } from '@velaros-ai/agent/protocol'
import { isEmpty, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type {
  HookPendingCard,
  HookCardActionKind,
  HookCardActionPolicy,
  HookCardActionSelection,
  HookExplicitCardResult,
  HookCardResultResolution,
} from '../types/HooksTypes'
import { normalizeHookText } from './HooksEvents'

/** 每种确认卡动作的方向和载荷要求，与卡片协议的动作闭集对应。 */
const ActionPolicies = {
  acknowledge: { intent: 'approve', requiresPayload: false },
  enable_prompt_features: { intent: 'approve', requiresPayload: false },
  reject: { intent: 'reject', requiresPayload: false },
  submit_input: { intent: 'approve', requiresPayload: true },
  submit_form: { intent: 'approve', requiresPayload: true },
} satisfies Record<HookCardActionKind, HookCardActionPolicy>

/** 仅允许卡片声明的用户动作。 */
function isCardAction(value: string): value is HookCardActionKind {
  return Object.hasOwn(ActionPolicies, value)
}

/** 按当前卡片动作面选择无需编造载荷的动作。 */
export function selectHeadlessCardAction(
  kinds: readonly string[],
  approved: boolean
): HookCardActionSelection {
  let payloadRequired = false
  for (const kind of kinds) {
    if (!isCardAction(kind)) continue
    const policy = ActionPolicies[kind]
    if (policy.intent !== (approved ? 'approve' : 'reject')) continue
    if (policy.requiresPayload) {
      payloadRequired = true
      continue
    }
    return { actionKind: kind, gapReason: null }
  }
  return {
    actionKind: null,
    gapReason: payloadRequired ? 'requires_payload' : 'no_matching_action',
  }
}

/** 通知卡不参与执行的确认决策。 */
export function blockingHookCards(cards: readonly HookPendingCard[]): HookPendingCard[] {
  return cards.filter((card) => card.blocking)
}

/** 显式结果核对当前阻塞卡及动作；缺席时仅派生不需要用户载荷的动作。 */
export function resolveHookCardResults(
  entries: LooseOptional<readonly HookExplicitCardResult[]>,
  pendingCards: readonly HookPendingCard[],
  approved: boolean
): HookCardResultResolution {
  const cards = blockingHookCards(pendingCards)
  const explicit = !!entries?.length
  const result: HookCardResultResolution = {
    results: [],
    source: explicit ? 'explicit' : 'none',
    uncovered: [],
  }
  const seen = new Set<string>()
  for (const entry of explicit ? entries! : cards.map((card) => ({ cardId: card.id, approved }))) {
    const card = cards.find((item) => item.id === entry.cardId)
    if (!card || seen.has(entry.cardId))
      throw new AppError(
        'VALIDATION',
        `Confirmation card "${entry.cardId}" is unavailable or duplicated.`
      )
    seen.add(entry.cardId)
    const declared = normalizeHookText('actionKind' in entry ? entry.actionKind : null)
    if (
      declared &&
      (!isCardAction(declared) || !card.actions.some((action) => action.kind === declared))
    ) {
      throw new AppError(
        'VALIDATION',
        `Action "${declared}" is not available on confirmation card "${card.id}".`
      )
    }
    const selection =
      declared && isCardAction(declared)
        ? { actionKind: declared, gapReason: null }
        : selectHeadlessCardAction(
            card.actions.map((action) => action.kind),
            entry.approved
          )
    if (!selection.actionKind) {
      result.uncovered.push({ cardId: entry.cardId, reason: selection.gapReason! })
      continue
    }
    const cardResult: UserActionCardResult = {
      cardId: entry.cardId,
      actionKind: selection.actionKind,
      approved: entry.approved,
    }
    if ('message' in entry) cardResult.message = toOptional(normalizeHookText(entry.message))
    if ('values' in entry) cardResult.values = entry.values
    result.results.push(cardResult)
  }
  if (!explicit && !isEmpty(result.results)) result.source = 'derived'
  return result
}
