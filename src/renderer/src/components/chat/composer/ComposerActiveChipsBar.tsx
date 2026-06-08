import { Inline } from '@velaros/ui/primitives/layout/Inline'
import { memo, type ReactElement, type ReactNode, useMemo } from 'react'
import {
  CursorClickIcon,
  DatabaseIcon,
  FileCodeIcon,
  FlowArrowIcon,
  GlobeIcon,
  ListChecksIcon,
  PackageIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  TargetIcon,
} from '@phosphor-icons/react'

import { DefaultSessionAutoMemoryEnabled } from '@velaros/core/constants/config'
import { DefaultRunProfileSelectionId } from '@velaros/core/constants/runProfiles'
import type {
  BrowserControlMode,
  BrowserElementSelection,
  ChatPromptFeatureId,
  RunProfileSelectionId,
  SessionPermissionApprovalMode,
} from '@velaros/core/types'
import { StyleUtils } from '@utils/style/style.utils'
import type { MessageKey } from '@/i18n'

import type { ChatInputPromptFeatureGroupOption, ChatInputSkillOption } from './chatInputTypes'
import { ChromeBrowserIcon } from './chatInputUtils'
import { formatComposerMenuItemHelp } from './addMenu/ComposerMenuItemChrome'
import { ComposerActiveChip } from './ComposerActiveChip'
import {
  COMPOSER_PRIMARY_PANEL_SLOT_ORDER,
  COMPOSER_PRIMARY_PANEL_SLOTS_WITHOUT_ACTIVE_CHIPS,
  type ComposerPrimaryPanelSlotId,
} from './composerPrimaryPanelOrder'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

const cx = StyleUtils.bindCx(styles)
const EmptyLockedPromptFeatures: ChatPromptFeatureId[] = []

function formatBrowserElementSelectionTitle(
  selection: BrowserElementSelection,
  stepLabel: string
): string {
  let title = ''
  const appendPart = (value: LooseOptional<string>): void => {
    if (!value) return

    title = title ? `${title} · ${value}` : value
  }

  appendPart(selection.label)
  appendPart(
    selection.interactionSteps?.length
      ? `${selection.interactionSteps.length} ${stepLabel}`
      : null
  )
  appendPart(`${selection.rect.centerX},${selection.rect.centerY}`)

  return title
}

export interface ComposerActiveChipsBarProps {
  t: (key: MessageKey) => string
  disabled: boolean
  canTogglePlanFeature: boolean
  planModeActive: boolean
  onClearPlanMode: () => void
  canToggleWorkspaceSandbox: boolean
  workspaceSandboxActive: boolean
  onClearWorkspaceSandbox: () => void
  canToggleGoalMode: boolean
  goalModeActive: boolean
  onClearGoalMode: () => void
  canToggleWebSearch: boolean
  pureChatMode: boolean
  webSearchEnabled: boolean
  onClearWebSearch: () => void
  isOrchestratorModeActive: boolean
  showAutoMemoryChip: boolean
  autoMemoryEnabled: boolean
  onEnableAutoMemory: () => void
  hasPermissionControl: boolean
  permissionApprovalMode: SessionPermissionApprovalMode
  onResetPermissionToLowRisk: () => void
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

function ComposerActiveChipsBarInner({
  t,
  disabled,
  canTogglePlanFeature,
  planModeActive,
  onClearPlanMode,
  canToggleWorkspaceSandbox,
  workspaceSandboxActive,
  onClearWorkspaceSandbox,
  canToggleGoalMode,
  goalModeActive,
  onClearGoalMode,
  canToggleWebSearch,
  pureChatMode,
  webSearchEnabled,
  onClearWebSearch,
  isOrchestratorModeActive,
  showAutoMemoryChip,
  autoMemoryEnabled,
  onEnableAutoMemory,
  hasPermissionControl,
  permissionApprovalMode,
  onResetPermissionToLowRisk,
  runProfile,
  onClearRunProfile,
  browserControlMode,
  onResetBrowserControlMode,
  browserElementSelections,
  onRemoveBrowserElementSelection,
  activePluginOptions,
  activeSkillOptions,
  lockedPromptFeatures = EmptyLockedPromptFeatures,
  updateOrchestratorMode,
  updatePromptFeatureGroup,
  updateSelectedSkill,
}: ComposerActiveChipsBarProps): Nullable<ReactElement> {
  const showAutoMemoryDisabledChip =
    showAutoMemoryChip && autoMemoryEnabled !== DefaultSessionAutoMemoryEnabled
  const autoMemoryChipTitle = `${t('memory.autoMemoryLabel')}: ${t('memory.autoMemoryDisabledShort')}`
  const showWebSearchChip = canToggleWebSearch && !pureChatMode && webSearchEnabled
  const showFullAccessPermissionChip =
    hasPermissionControl && permissionApprovalMode === 'full-access'
  const permissionChipTitle = `${t('chat.composerPermissions')}: ${t('chat.composerPermissionFullAccess')}`
  const showRunProfileChip = runProfile !== DefaultRunProfileSelectionId
  const runProfileChipTitle = `${t('chat.composerRunProfile')}: ${t(
    `chat.composerRunProfile_${runProfile}`
  )}`
  const showScreenFirstBrowserChip = browserControlMode === 'screen-first'
  const lockedPromptFeatureSet = useMemo(
    () => new Set<ChatPromptFeatureId>(lockedPromptFeatures),
    [lockedPromptFeatures]
  )
  const browserControlModeChipTitle = `${t('chat.composerPluginBrowser')}: ${t(
    'chat.composerBrowserControlMode_screen-first'
  )}`

  function slotChips(slot: ComposerPrimaryPanelSlotId): ReactNode[] {
    if (showRunProfileChip && slot !== 'run-profile' && slot !== 'goal-mode') return []

    if (COMPOSER_PRIMARY_PANEL_SLOTS_WITHOUT_ACTIVE_CHIPS.has(slot)) return []

    switch (slot) {
      case 'goal-mode':
        return canToggleGoalMode && goalModeActive
          ? [
              <ComposerActiveChip
                key={slot}
                chipDataPluginId="goal-mode"
                title={t('chat.composerGoalMode')}
                label={t('chat.composerGoalMode')}
                icon={<TargetIcon size={12} weight="bold" />}
                disabled={disabled}
                onRemove={onClearGoalMode}
                removeAriaLabel={t('chat.composerGoalMode')}
              />,
            ]
          : []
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
      case 'experimental':
        return [
          ...(isOrchestratorModeActive
            ? [
                <ComposerActiveChip
                  key="experimental-orchestrator"
                  chipDataPluginId="orchestrator"
                  title={formatComposerMenuItemHelp(t('chat.composerOrchestratorModeHint'), {
                    experimental: true,
                    experimentalLabel: t('chat.composerExperimentalBadge'),
                  })}
                  label={t('chat.composerOrchestratorMode')}
                  icon={<FlowArrowIcon size={12} weight="bold" />}
                  tone="experimental"
                  disabled={disabled}
                  onRemove={() => updateOrchestratorMode(false)}
                  removeAriaLabel={t('chat.composerOrchestratorMode')}
                />,
              ]
            : []),
          ...(canToggleWorkspaceSandbox && workspaceSandboxActive
            ? [
                <ComposerActiveChip
                  key="experimental-workspace-sandbox"
                  chipDataPluginId="workspace-sandbox"
                  title={formatComposerMenuItemHelp(t('chat.composerWorkspaceSandboxHint'), {
                    experimental: true,
                    experimentalLabel: t('chat.composerExperimentalBadge'),
                  })}
                  label={t('chat.composerWorkspaceSandbox')}
                  icon={<PackageIcon size={12} weight="bold" />}
                  tone="experimental"
                  disabled={disabled}
                  onRemove={onClearWorkspaceSandbox}
                  removeAriaLabel={t('chat.composerWorkspaceSandbox')}
                />,
              ]
            : []),
        ]
      case 'web-search':
        return showWebSearchChip
          ? [
              <ComposerActiveChip
                key={slot}
                chipDataPluginId="web-search"
                title={t('chat.composerWebSearch')}
                label={t('chat.composerWebSearch')}
                icon={<GlobeIcon size={12} weight="bold" />}
                disabled={disabled}
                onRemove={onClearWebSearch}
                removeAriaLabel={t('chat.composerWebSearch')}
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
          const title = formatBrowserElementSelectionTitle(
            selection,
            t('browser.elementPickerSteps')
          )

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

  const chipNodes: ReactNode[] = []
  for (const slot of COMPOSER_PRIMARY_PANEL_SLOT_ORDER) {
    chipNodes.push(...slotChips(slot))
  }

  if (chipNodes.isEmpty) return null

  return (
    <Inline className={styles.activePluginBar} gap="sm" wrap="wrap">
      {chipNodes}
    </Inline>
  )
}

export const ComposerActiveChipsBar = memo(ComposerActiveChipsBarInner)
ComposerActiveChipsBar.displayName = 'ComposerActiveChipsBar'
