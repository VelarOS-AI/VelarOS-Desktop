import type { UserActionCard, UserActionCardAction, UserActionCardIcon } from '@shared/types'

export type UserActionCardVisualIcon = UserActionCardIcon | 'input'

const PATH_HINT_PATTERN =
  /路径|path|workspace|工作区|项目|目录|folder|repository|repo|root/i

const CARD_ICON_CLASS: Record<UserActionCardVisualIcon, string> = {
  info: 'cardIconInfo',
  warning: 'cardIconWarning',
  success: 'cardIconSuccess',
  danger: 'cardIconDanger',
  plugin: 'cardIconPlugin',
  tool: 'cardIconTool',
  workspace: 'cardIconWorkspace',
  memory: 'cardIconMemory',
  input: 'cardIconInput',
}

function primaryAction(card: Pick<UserActionCard, 'actions'>): UserActionCardAction | undefined {
  return card.actions[0]
}

function textHints(card: Pick<UserActionCard, 'title' | 'description'>): string {
  return `${card.title}\n${card.description}`
}

function looksLikePathRequest(card: Pick<UserActionCard, 'title' | 'description'>): boolean {
  return PATH_HINT_PATTERN.test(textHints(card))
}

/** 根据卡片语义与主操作推断左侧展示图标，避免模型一律填 workspace/info。 */
export function resolveUserActionCardVisualIcon(
  card: Pick<UserActionCard, 'icon' | 'actions' | 'title' | 'description'>
): UserActionCardVisualIcon {
  const explicit = card.icon
  if (explicit && explicit !== 'info') {
    return explicit
  }

  const action = primaryAction(card)
  if (!action) {
    return explicit ?? 'info'
  }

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
