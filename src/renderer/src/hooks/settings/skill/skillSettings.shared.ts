import { DefaultAgentSkillPriority } from '@shared/constants/skills'
import type { AgentRoleId, AgentSkillConfig } from '@shared/types'
import type { I18nContextValue } from '@/i18n/core/i18n.shared'

export function createSkillId(): string {
  return `global:${globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)}`
}

export function createSkillDraft(skill?: AgentSkillConfig): AgentSkillConfig {
  if (skill) {
    return structuredClone(skill)
  }

  return {
    id: createSkillId(),
    label: '',
    description: '',
    enabled: true,
    roleIds: ['solo-agent'],
    priority: DefaultAgentSkillPriority,
    markdown: '',
    updatedAt: Date.now(),
  }
}

export function getRoleLabel(roleId: AgentRoleId, t: I18nContextValue['t']): string {
  switch (roleId) {
    case 'chat':
      return t('settings.skillRoleChat')
    case 'operator':
      return t('settings.skillRoleOperator')
    case 'architect':
      return t('settings.skillRoleArchitect')
    case 'browser':
      return t('settings.skillRoleBrowser')
    case 'coder':
      return t('settings.skillRoleCoder')
    default:
      return t('settings.skillRoleSingle')
  }
}
