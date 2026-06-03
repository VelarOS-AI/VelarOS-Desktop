import {
  BrainIcon,
  CursorClickIcon,
  DatabaseIcon,
  FileCodeIcon,
  FlowArrowIcon,
  ListChecksIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  WrenchIcon,
} from '@phosphor-icons/react'
import { StyleUtils } from '@utils'
import type { ReactElement, ReactNode } from 'react'

import { Inline } from '@velaros/ui-foundation'

import {
  DefaultSessionAutoMemoryEnabled,
  DefaultSystemConfig,
} from '@shared/constants/config'
import { DefaultRunProfileSelectionId } from '@shared/constants/runProfiles'
import { DefaultToolSurfaceProfileId } from '@shared/constants/toolSurfaceProfiles'
import type {
  AgentExperienceMode,
  BrowserControlMode,
  BrowserElementSelection,
  ChatPromptFeatureId,
  RunProfileSelectionId,
  SessionPermissionApprovalMode,
  ThinkingDepth,
  ToolSurfaceProfileId,
} from '@shared/types'
import type { MessageKey } from '@/i18n'

import type { ChatInputPromptFeatureGroupOption, ChatInputSkillOption } from './chatInputTypes'
import { ChromeBrowserIcon } from './chatInputUtils'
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
  showAutoMemoryChip: boolean
  autoMemoryEnabled: boolean
  onEnableAutoMemory: () => void
  hasPermissionControl: boolean
  permissionApprovalMode: SessionPermissionApprovalMode
  onResetPermissionToLowRisk: () => void
  toolSurfaceProfile: ToolSurfaceProfileId
  onClearToolSurface: () => void
  runProfile: RunProfileSelectionId
  onClearRunProfile: () => void
  browserControlMode: BrowserControlMode
  onResetBrowserControlMode: () => void
  browserElementSelections: BrowserElementSelection[]
  onRemoveBrowserElementSelection?: (id: string) => void
  activePluginOptions: ChatInputPromptFeatureGroupOption[]
  activeSkillOptions: ChatInputSkillOption[]
  lockedPromptFeatures?: ChatPromptFeatureId[]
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
  showAutoMemoryChip,
  autoMemoryEnabled,
  onEnableAutoMemory,
  hasPermissionControl,
  permissionApprovalMode,
  onResetPermissionToLowRisk,
  toolSurfaceProfile,
  onClearToolSurface,
  runProfile,
  onClearRunProfile,
  browserControlMode,
  onResetBrowserControlMode,
  browserElementSelections,
  onRemoveBrowserElementSelection,
  activePluginOptions,
  activeSkillOptions,
  lockedPromptFeatures = [],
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
  const showAutoMemoryDisabledChip =
    showAutoMemoryChip && autoMemoryEnabled !== DefaultSessionAutoMemoryEnabled
  const autoMemoryChipTitle = `${t('memory.autoMemoryLabel')}: ${t('memory.autoMemoryDisabledShort')}`
  const showFullAccessPermissionChip =
    hasPermissionControl && permissionApprovalMode === 'full-access'
  const permissionChipTitle = `${t('chat.composerPermissions')}: ${t('chat.composerPermissionFullAccess')}`
  const showToolSurfaceChip = toolSurfaceProfile !== DefaultToolSurfaceProfileId
  const toolSurfaceChipTitle = `${t('chat.composerToolSurface')}: ${t(
    `chat.composerToolSurface_${toolSurfaceProfile}`
  )}`
  const showRunProfileChip = runProfile !== DefaultRunProfileSelectionId
  const runProfileChipTitle = `${t('chat.composerRunProfile')}: ${t(
    `chat.composerRunProfile_${runProfile}`
  )}`
  const showScreenFirstBrowserChip = browserControlMode === 'screen-first'
  const lockedPromptFeatureSet = new Set<ChatPromptFeatureId>(lockedPromptFeatures)
  const browserControlModeChipTitle = `${t('chat.composerPluginBrowser')}: ${t(
    'chat.composerBrowserControlMode_screen-first'
  )}`

  function slotChips(slot: ComposerPrimaryPanelSlotId): ReactNode[] {
    if (showRunProfileChip && slot !== 'run-profile') {
      return []
    }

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
      case 'orchestrator':
        return isOrchestratorModeActive
          ? [
              <ComposerActiveChip
                key={slot}
                chipDataPluginId="orchestrator"
                title={t('chat.composerOrchestratorMode')}
                label={t('chat.composerOrchestratorMode')}
                icon={<FlowArrowIcon size={12} />}
                tone="experimental"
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
                icon={<BrainIcon size={12} />}
                showRemoveButton={false}
              />,
            ]
          : []
      case 'auto-memory':
        return showAutoMemoryDisabledChip
          ? [
              <ComposerActiveChip
                key={slot}
                chipDataPluginId="auto-memory"
                title={autoMemoryChipTitle}
                label={autoMemoryChipTitle}
                icon={<DatabaseIcon size={12} />}
                disabled={disabled}
                onRemove={onEnableAutoMemory}
                removeAriaLabel={autoMemoryChipTitle}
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
      case 'tool-surface':
        return showToolSurfaceChip
          ? [
              <ComposerActiveChip
                key={slot}
                chipDataPluginId="tool-surface"
                title={toolSurfaceChipTitle}
                label={toolSurfaceChipTitle}
                icon={<WrenchIcon size={12} />}
                disabled={disabled}
                onRemove={onClearToolSurface}
                removeAriaLabel={toolSurfaceChipTitle}
              />,
            ]
          : []
      case 'run-profile':
        return showRunProfileChip
          ? [
              <ComposerActiveChip
                key={slot}
                chipDataPluginId="run-profile"
                title={runProfileChipTitle}
                label={runProfileChipTitle}
                icon={<SlidersHorizontalIcon size={12} />}
                disabled={disabled}
                onRemove={onClearRunProfile}
                removeAriaLabel={runProfileChipTitle}
              />,
            ]
          : []
      case 'browser-elements':
        return browserElementSelections.map((selection) => {
          const title = [
            selection.label,
            selection.interactionSteps?.length
              ? `${selection.interactionSteps.length} ${t('browser.elementPickerSteps')}`
              : null,
            `${selection.rect.centerX},${selection.rect.centerY}`,
          ]
            .filter((value): value is string => !!value)
            .join(' · ')

          return (
            <ComposerActiveChip
              key={`${slot}-${selection.id}`}
              chipDataPluginId="browser-element"
              title={title}
              label={selection.label}
              icon={<CursorClickIcon size={12} weight="bold" />}
              disabled={disabled}
              onRemove={
                optionalWhenLazy(onRemoveBrowserElementSelection, () => () => onRemoveBrowserElementSelection!(selection.id))
              }
              removeAriaLabel={selection.label}
            />
          )
        })
      case 'plugins':
        return [
          ...activePluginOptions.map((option) => {
            const Icon = option.icon
            const isLocked = option.featureIds.some((feature) =>
              lockedPromptFeatureSet.has(feature)
            )

            return (
              <ComposerActiveChip
                key={`${slot}-${option.id}`}
                chipDataPluginId={option.id}
                title={t(option.labelKey)}
                label={t(option.labelKey)}
                icon={<Icon size={12} weight="fill" />}
                disabled={disabled}
                onRemove={optionalWhenLazy(!isLocked, () => () => updatePromptFeatureGroup(option, false))}
                removeAriaLabel={optionalWhenLazy(!isLocked, () => t(option.labelKey))}
                showRemoveButton={!isLocked}
              />
            )
          }),
          ...(showScreenFirstBrowserChip
            ? [
                <ComposerActiveChip
                  key={`${slot}-browser-screen-first`}
                  chipDataPluginId="browser"
                  title={browserControlModeChipTitle}
                  label={browserControlModeChipTitle}
                  icon={<ChromeBrowserIcon size={12} />}
                  disabled={disabled}
                  onRemove={onResetBrowserControlMode}
                  removeAriaLabel={browserControlModeChipTitle}
                />,
              ]
            : []),
        ]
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
