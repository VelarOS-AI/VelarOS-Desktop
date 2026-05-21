import {
  FileCodeIcon,
  FlowArrowIcon,
  ListChecksIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  UsersThreeIcon,
} from '@phosphor-icons/react'
import { StyleUtils } from '@utils'
import type { ReactElement, ReactNode } from 'react'

import { Inline } from '@velaros/ui-foundation'

import { DefaultSystemConfig } from '@shared/constants/config'
import type { AgentExperienceMode, SessionPermissionApprovalMode, ThinkingDepth } from '@shared/types'
import type { MessageKey } from '@/i18n'

import type { ChatInputPromptFeatureGroupOption, ChatInputSkillOption } from './chatInputTypes'
import { ComposerActiveChip } from './ComposerActiveChip'
import {
  COMPOSER_PRIMARY_PANEL_SLOT_ORDER,
  COMPOSER_PRIMARY_PANEL_SLOTS_WITHOUT_ACTIVE_CHIPS,
  type ComposerPrimaryPanelSlotId,
} from './composerPrimaryPanelOrder'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

const cx = StyleUtils.bindCx(styles)

function resolveThinkingDepthLabel(
  thinkingDepth: ThinkingDepth,
  t: (key: MessageKey) => string
): string {
  switch (thinkingDepth) {
    case 'fast':
      return t('settings.thinkingDepthFastShort')
    case 'deep':
      return t('settings.thinkingDepthDeepShort')
    case 'balanced':
      return t('settings.thinkingDepthBalancedShort')
  }
}

export interface ComposerActiveChipsBarProps {
  t: (key: MessageKey) => string
  disabled: boolean
  canTogglePlanFeature: boolean
  planModeActive: boolean
  onClearPlanMode: () => void
  hasExecutionModeControl: boolean
  agentExperienceMode: AgentExperienceMode
  onClearTeamMode: () => void
  isOrchestratorModeActive: boolean
  showThinkingDepthChip: boolean
  thinkingDepth: ThinkingDepth
  thinkingDepthOptions: Array<{ value: ThinkingDepth; label: string }>
  hasPermissionControl: boolean
  permissionApprovalMode: SessionPermissionApprovalMode
  onResetPermissionToLowRisk: () => void
  activePluginOptions: ChatInputPromptFeatureGroupOption[]
  activeSkillOptions: ChatInputSkillOption[]
  updateOrchestratorMode: (next: boolean) => void
  updatePromptFeatureGroup: (option: ChatInputPromptFeatureGroupOption, enabled: boolean) => void
  updateSelectedSkill: (skillId: string, selected: boolean) => void
}

export function ComposerActiveChipsBar({
  t,
  disabled,
  canTogglePlanFeature,
  planModeActive,
  onClearPlanMode,
  hasExecutionModeControl,
  agentExperienceMode,
  onClearTeamMode,
  isOrchestratorModeActive,
  showThinkingDepthChip,
  thinkingDepth,
  thinkingDepthOptions,
  hasPermissionControl,
  permissionApprovalMode,
  onResetPermissionToLowRisk,
  activePluginOptions,
  activeSkillOptions,
  updateOrchestratorMode,
  updatePromptFeatureGroup,
  updateSelectedSkill,
}: ComposerActiveChipsBarProps): Nullable<ReactElement> {
  const activeThinkingDepthLabel =
    resolveThinkingDepthLabel(thinkingDepth, t) ??
    thinkingDepthOptions.find((option) => option.value === thinkingDepth)?.label
  const activeThinkingDepthTitle = `${t('settings.thinkingDepthLabel')}: ${activeThinkingDepthLabel}`

  const showTeamChip = hasExecutionModeControl && agentExperienceMode === 'team'
  const showNonDefaultThinkingDepthChip =
    showThinkingDepthChip && thinkingDepth !== DefaultSystemConfig.thinkingDepth
  const showFullAccessPermissionChip =
    hasPermissionControl && permissionApprovalMode === 'full-access'
  const permissionChipTitle = `${t('chat.composerPermissions')}: ${t('chat.composerPermissionFullAccess')}`

  function slotChips(slot: ComposerPrimaryPanelSlotId): ReactNode[] {
    if (COMPOSER_PRIMARY_PANEL_SLOTS_WITHOUT_ACTIVE_CHIPS.has(slot)) {
      return []
    }

    switch (slot) {
      case 'plan':
        return canTogglePlanFeature && planModeActive
          ? [
              <ComposerActiveChip
                key={slot}
                chipDataPluginId="plan"
                title={t('chat.composerPlanMode')}
                label={t('chat.composerPlanMode')}
                icon={<ListChecksIcon size={12} weight="bold" />}
                disabled={disabled}
                onRemove={onClearPlanMode}
                removeAriaLabel={t('chat.composerPlanMode')}
              />,
            ]
          : []
      case 'team':
        return showTeamChip
          ? [
              <ComposerActiveChip
                key={slot}
                chipDataPluginId="team"
                title={t('settings.agentExperienceTeam')}
                label={t('settings.agentExperienceTeam')}
                icon={<UsersThreeIcon size={12} />}
                disabled={disabled}
                onRemove={onClearTeamMode}
                removeAriaLabel={t('settings.agentExperienceTeam')}
              />,
            ]
          : []
      case 'orchestrator':
        return isOrchestratorModeActive
          ? [
              <ComposerActiveChip
                key={slot}
                chipDataPluginId="orchestrator"
                title={t('chat.composerOrchestratorMode')}
                label={t('chat.composerOrchestratorMode')}
                icon={<FlowArrowIcon size={12} />}
                disabled={disabled}
                onRemove={() => updateOrchestratorMode(false)}
                removeAriaLabel={t('chat.composerOrchestratorMode')}
              />,
            ]
          : []
      case 'thinking-depth':
        return showNonDefaultThinkingDepthChip
          ? [
              <ComposerActiveChip
                key={slot}
                chipDataPluginId="thinking-depth"
                title={activeThinkingDepthTitle}
                label={activeThinkingDepthTitle}
                icon={<SlidersHorizontalIcon size={12} />}
                showRemoveButton={false}
              />,
            ]
          : []
      case 'permissions':
        return showFullAccessPermissionChip
          ? [
              <ComposerActiveChip
                key={slot}
                chipDataPluginId="permissions"
                title={permissionChipTitle}
                label={permissionChipTitle}
                icon={<ShieldCheckIcon size={12} weight="bold" />}
                disabled={disabled}
                onRemove={onResetPermissionToLowRisk}
                removeAriaLabel={permissionChipTitle}
              />,
            ]
          : []
      case 'plugins':
        return activePluginOptions.map((option) => {
          const Icon = option.icon

          return (
            <ComposerActiveChip
              key={`${slot}-${option.id}`}
              chipDataPluginId={option.id}
              title={t(option.labelKey)}
              label={t(option.labelKey)}
              icon={<Icon size={12} weight="fill" />}
              disabled={disabled}
              onRemove={() => updatePromptFeatureGroup(option, false)}
              removeAriaLabel={t(option.labelKey)}
            />
          )
        })
      case 'skills':
        return activeSkillOptions.map((skill) => (
          <ComposerActiveChip
            key={`${slot}-${skill.id}`}
            className={cx('activePluginChip', 'activeSkillChip')}
            chipDataSkillId={skill.id}
            title={skill.description || skill.label}
            label={skill.label}
            icon={<FileCodeIcon size={12} weight="fill" />}
            disabled={disabled}
            onRemove={() => updateSelectedSkill(skill.id, false)}
            removeAriaLabel={skill.label}
          />
        ))
      default:
        return []
    }
  }

  const chipNodes = COMPOSER_PRIMARY_PANEL_SLOT_ORDER.flatMap((slot) => slotChips(slot))

  if (chipNodes.isEmpty) {
    return null
  }

  return (
    <Inline className={styles.activePluginBar} gap="sm" wrap="wrap">
      {chipNodes}
    </Inline>
  )
}
