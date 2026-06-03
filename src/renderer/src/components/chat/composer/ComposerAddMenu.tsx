import React, { Fragment, useEffect, useState } from 'react'
import {
  BrainIcon,
  CaretRightIcon,
  ChatsCircleIcon,
  DatabaseIcon,
  FileCodeIcon,
  FlaskIcon,
  FlowArrowIcon,
  ListChecksIcon,
  PaperclipIcon,
  PlusIcon,
  PuzzlePieceIcon,
  QuestionMarkIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  WrenchIcon,
} from '@phosphor-icons/react'
import type { ReactElement, ReactNode } from 'react'

import {
  BubbleTooltip,
  Button,
  IconButton,
  SettingsPanelDialog,
  Switch,
  Text,
} from '@velaros/ui-foundation'

import { RunProfileSelectionIds } from '@shared/constants/runProfiles'
import { ToolSurfaceProfileIds } from '@shared/constants/toolSurfaceProfiles'
import type {
  AgentExperienceMode,
  BrowserControlMode,
  ChatPromptFeatureId,
  RunProfileSelectionId,
  SessionPermissionApprovalMode,
  ThinkingDepth,
  ToolSurfaceProfileId,
} from '@shared/types'
import {
  BusinessCascadingMenu,
  BusinessCascadingMenuItem,
  BusinessCascadingSubmenuSection,
} from '@components/business/menu'
import type { MessageKey } from '@/i18n'

import type {
  ChatInputManualTestPromptOption,
  ChatInputPromptFeatureGroupOption,
  ChatInputSkillOption,
  ComposerSubmenuId,
} from './chatInputTypes'
import {
  ChatPromptFeatureOptions,
  getManualTestPromptIcon,
  OfficePromptFeatureOptions,
} from './chatInputUtils'
import {
  COMPOSER_PRIMARY_PANEL_SLOT_ORDER,
  type ComposerPrimaryPanelSlotId,
} from './composerPrimaryPanelOrder'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

function ComposerMenuHelpIcon({
  content,
}: {
  content: string
}): ReactElement {
  return (
    <BubbleTooltip
      content={content}
      ariaLabel={content}
      side="top"
      align="center"
      sideOffset={8}
    >
      <span
        className={styles.composerMenuHelpButton}
        tabIndex={0}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <QuestionMarkIcon size={10} weight="bold" />
      </span>
    </BubbleTooltip>
  )
}

function ComposerMenuItemBody({
  label,
  help,
}: {
  label: ReactNode
  help?: string
}): ReactElement {
  return (
    <span className={styles.composerMenuItemBody}>
      <Text className={styles.composerMenuItemBodyLabel}>{label}</Text>
      {help ? <ComposerMenuHelpIcon content={help} /> : null}
    </span>
  )
}

const BrowserControlModeOptions: Array<{
  value: BrowserControlMode
  labelKey: MessageKey
}> = [
  {
    value: 'code-first',
    labelKey: 'chat.composerBrowserControlMode_code-first',
  },
  {
    value: 'screen-first',
    labelKey: 'chat.composerBrowserControlMode_screen-first',
  },
]

export interface ComposerAddMenuChromeProps {
  disabled: boolean
  t: (key: MessageKey, params?: Record<string, string | number>) => string
  anchorMenuLabel: string
}

export interface ComposerAddMenuMenuProps {
  menuOpen: boolean
  onMenuOpenChange: (open: boolean) => void
  activeSubmenuId: Nullable<ComposerSubmenuId>
  onActiveSubmenuChangeFromCascading: (submenuId: Nullable<string>) => void
  onCloseSubmenus: () => void
}

export interface ComposerAddMenuAttachmentsProps {
  showAddFilesItem: boolean
  onSelectFilesClick: () => void
}

export interface ComposerAddMenuOrchestratorProps {
  showOrchestratorToggle: boolean
  canUseOrchestrator: boolean
  isOrchestratorModeActive: boolean
  updateOrchestratorMode: (enabled: boolean) => void
}

export interface ComposerAddMenuExecutionProps {
  showExecutionModeControl: boolean
  showThinkingDepthControl: boolean
  showAutoMemoryControl: boolean
  showPermissionControl: boolean
  agentExperienceMode: AgentExperienceMode
  teamModeAvailable: boolean
  teamModeUnavailableReason?: string
  thinkingDepth: ThinkingDepth
  thinkingDepthOptions: Array<{ value: ThinkingDepth; label: string }>
  autoMemoryEnabled: boolean
  permissionApprovalMode: SessionPermissionApprovalMode
  updateAgentExperienceMode: (mode: AgentExperienceMode) => void
  updatePermissionApprovalMode: (mode: SessionPermissionApprovalMode) => void
  updateAutoMemoryEnabled: (enabled: boolean) => void
  updateThinkingDepth: (strategy: ThinkingDepth) => void
}

export interface ComposerAddMenuToolSurfaceProps {
  showToolSurfaceControl: boolean
  toolSurfaceProfile: ToolSurfaceProfileId
  updateToolSurfaceProfile: (profile: ToolSurfaceProfileId) => void
}

export interface ComposerAddMenuRunProfileProps {
  showRunProfileControl: boolean
  runProfile: RunProfileSelectionId
  updateRunProfile: (profile: RunProfileSelectionId) => void
}

export interface ComposerAddMenuFeaturesProps {
  showPromptFeatureToggles: boolean
  showPluginsSubmenu: boolean
  showSkillsSubmenu: boolean
  showTestsSubmenu: boolean
  showQuickPromptsSubmenu: boolean
  composerOfficeDetailOpen: boolean
  setComposerOfficeDetailOpen: (open: boolean) => void
  selectedPromptFeatures: ReadonlySet<ChatPromptFeatureId>
  hasOfficeFeatureSelected: boolean
  availableSkills: ChatInputSkillOption[]
  manualTestPrompts: ChatInputManualTestPromptOption[]
  quickPrompts: ChatInputManualTestPromptOption[]
  browserControlMode: BrowserControlMode
  selectedSkillIdSet: ReadonlySet<string>
  updatePromptFeature: (feature: ChatPromptFeatureId, enabled: boolean) => void
  updateBrowserControlMode: (mode: BrowserControlMode) => void
  updatePromptFeatureGroup: (option: ChatInputPromptFeatureGroupOption, enabled: boolean) => void
  updateSelectedSkill: (skillId: string, enabled: boolean) => void
  handleTogglePluginFeature: (feature: ChatPromptFeatureId) => void
  handleSelectManualTestPrompt: (option: ChatInputManualTestPromptOption) => void
  handleSelectQuickPrompt: (option: ChatInputManualTestPromptOption) => void
}

export interface ComposerAddMenuProps {
  chrome: ComposerAddMenuChromeProps
  menu: ComposerAddMenuMenuProps
  attachments: ComposerAddMenuAttachmentsProps
  execution: ComposerAddMenuExecutionProps
  toolSurface: ComposerAddMenuToolSurfaceProps
  runProfile: ComposerAddMenuRunProfileProps
  orchestrator: ComposerAddMenuOrchestratorProps
  features: ComposerAddMenuFeaturesProps
}

export function ComposerAddMenu({
  chrome: { disabled, t, anchorMenuLabel },
  menu: {
    menuOpen,
    onMenuOpenChange,
    activeSubmenuId,
    onActiveSubmenuChangeFromCascading,
    onCloseSubmenus,
  },
  attachments: { showAddFilesItem, onSelectFilesClick },
  execution: {
    showExecutionModeControl,
    showThinkingDepthControl,
    showAutoMemoryControl,
    showPermissionControl,
    agentExperienceMode,
    teamModeAvailable,
    teamModeUnavailableReason,
    thinkingDepth,
    thinkingDepthOptions,
    autoMemoryEnabled,
    permissionApprovalMode,
    updateAgentExperienceMode,
    updatePermissionApprovalMode,
    updateAutoMemoryEnabled,
    updateThinkingDepth,
  },
  toolSurface: { showToolSurfaceControl, toolSurfaceProfile, updateToolSurfaceProfile },
  runProfile: {
    showRunProfileControl,
    runProfile,
    updateRunProfile,
  },
  orchestrator: {
    showOrchestratorToggle,
    canUseOrchestrator,
    isOrchestratorModeActive,
    updateOrchestratorMode,
  },
  features: {
    showPromptFeatureToggles,
    showPluginsSubmenu,
    showSkillsSubmenu,
    showTestsSubmenu,
    showQuickPromptsSubmenu,
    composerOfficeDetailOpen,
    setComposerOfficeDetailOpen,
    selectedPromptFeatures,
    hasOfficeFeatureSelected,
    availableSkills,
    manualTestPrompts,
    quickPrompts,
    browserControlMode,
    selectedSkillIdSet,
    updatePromptFeature,
    updateBrowserControlMode,
    updatePromptFeatureGroup,
    updateSelectedSkill,
    handleTogglePluginFeature,
    handleSelectManualTestPrompt,
    handleSelectQuickPrompt,
  },
}: ComposerAddMenuProps): ReactElement {
  const [fullAccessConfirmOpen, setFullAccessConfirmOpen] = useState(false)
  const [browserControlDetailOpen, setBrowserControlDetailOpen] = useState(false)
  const SubmenuDisclosureIcon = CaretRightIcon
  const agentExperienceTitle =
    agentExperienceMode === 'team' || teamModeAvailable
      ? t('settings.agentExperienceTeam')
      : (teamModeUnavailableReason ?? t('chat.composerTeamProviderRequired'))
  const permissionOptions = [
    {
      value: 'low-risk' as const,
      label: t('chat.composerPermissionLowRisk'),
      title: t('chat.composerPermissionLowRiskHint'),
    },
    {
      value: 'full-access' as const,
      label: t('chat.composerPermissionFullAccess'),
      title: t('chat.composerPermissionFullAccessHint'),
    },
  ] satisfies Array<{
    value: SessionPermissionApprovalMode
    label: string
    title: string
  }>

  function handlePermissionSelect(
    mode: SessionPermissionApprovalMode,
    closeMenu: () => void
  ): void {
    if (mode === permissionApprovalMode) {
      closeMenu()
      return
    }

    if (mode === 'full-access') {
      closeMenu()
      setFullAccessConfirmOpen(true)
      return
    }

    updatePermissionApprovalMode(mode)
    closeMenu()
  }

  function confirmFullAccess(): void {
    updatePermissionApprovalMode('full-access')
    setFullAccessConfirmOpen(false)
  }

  useEffect(() => {
    if (!menuOpen || activeSubmenuId !== 'plugins') {
      setBrowserControlDetailOpen(false)
    }
  }, [activeSubmenuId, menuOpen])

  return (
    <>
      <BusinessCascadingMenu
        open={menuOpen}
        onOpenChange={onMenuOpenChange}
        activeSubmenuId={activeSubmenuId}
        onActiveSubmenuChange={onActiveSubmenuChangeFromCascading}
        onCloseSubmenus={onCloseSubmenus}
        anchorClassName={styles.composerMenuAnchor}
        className={styles.composerMenuContent}
        side="top"
        align="start"
        sideOffset={8}
        anchor={({ getAnchorProps }) => (
          <IconButton
            {...getAnchorProps<HTMLButtonElement>({
              disabled,
            })}
            label={anchorMenuLabel}
            size="icon"
            disabled={disabled}
            className={styles.attachButton}
          >
            <PlusIcon size={14} weight="bold" />
          </IconButton>
        )}
      >
        {(menu) => {
          function primaryPanelSlotNode(slot: ComposerPrimaryPanelSlotId): ReactNode {
            switch (slot) {
              case 'quick-prompts':
                return showQuickPromptsSubmenu ? (
                  <Button
                    variant="ghost"
                    size="block"
                    {...menu.getSubmenuTriggerProps<HTMLButtonElement>('quick-prompts', {
                      className: menu.classes.item,
                    })}
                    disabled={disabled}
                  >
                    <ChatsCircleIcon size={14} />
                    <Text className={menu.classes.itemLabel}>{t('chat.composerQuickPrompts')}</Text>
                    <SubmenuDisclosureIcon size={12} className={menu.classes.disclosure} />
                  </Button>
                ) : null
              case 'attachments':
                return showAddFilesItem ? (
                  <Button
                    variant="ghost"
                    size="block"
                    {...menu.getLeafItemProps<HTMLButtonElement>({
                      className: menu.classes.item,
                    })}
                    onClick={onSelectFilesClick}
                    disabled={disabled}
                  >
                    <PaperclipIcon size={14} />
                    <Text className={menu.classes.itemLabel}>{t('chat.composerAddFiles')}</Text>
                  </Button>
                ) : null
              case 'plan':
                return showPromptFeatureToggles ? (
                  <div
                    {...menu.getLeafItemProps<HTMLDivElement>({
                      className: menu.classes.item,
                    })}
                    data-selected={optionalWhenLazy((selectedPromptFeatures.has('plan')), () => 'true')}
                  >
                    <ListChecksIcon size={14} />
                    <ComposerMenuItemBody
                      label={t('chat.composerPlanMode')}
                      help={t('chat.composerPlanModeHint')}
                    />
                    <Switch
                      size="sm"
                      tone="neutral"
                      checked={selectedPromptFeatures.has('plan')}
                      disabled={disabled}
                      onCheckedChange={(checked) => updatePromptFeature('plan', checked)}
                      className={styles.composerMenuSwitch}
                    />
                  </div>
                ) : null
              case 'orchestrator':
                return showOrchestratorToggle ? (
                  <div
                    {...menu.getLeafItemProps<HTMLDivElement>({
                      className: menu.classes.item,
                      title: canUseOrchestrator
                        ? t('chat.composerOrchestratorMode')
                        : t('chat.composerOrchestratorSoloOnly'),
                    })}
                    aria-disabled={!canUseOrchestrator}
                    data-plugin-id="orchestrator"
                    data-selected={optionalWhenLazy(isOrchestratorModeActive, () => 'true')}
                  >
                    <FlowArrowIcon size={14} />
                    <ComposerMenuItemBody
                      label={t('chat.composerOrchestratorMode')}
                      help={t('chat.composerOrchestratorModeHint')}
                    />
                    <Switch
                      size="sm"
                      tone="neutral"
                      checked={isOrchestratorModeActive}
                      disabled={disabled || !canUseOrchestrator}
                      onCheckedChange={updateOrchestratorMode}
                      className={styles.composerMenuSwitch}
                    />
                  </div>
                ) : null
              case 'thinking-depth':
                return showThinkingDepthControl ? (
                  <Button
                    variant="ghost"
                    size="block"
                    {...menu.getSubmenuTriggerProps<HTMLButtonElement>('thinking-depth', {
                      className: menu.classes.item,
                    })}
                    disabled={disabled}
                  >
                    <BrainIcon size={14} />
                    <ComposerMenuItemBody
                      label={t('settings.thinkingDepthLabel')}
                      help={t('settings.thinkingDepthHint')}
                    />
                    <SubmenuDisclosureIcon size={12} className={menu.classes.disclosure} />
                  </Button>
                ) : null
              case 'auto-memory':
                return showAutoMemoryControl ? (
                  <div
                    {...menu.getLeafItemProps<HTMLDivElement>({
                      className: menu.classes.item,
                    })}
                    data-selected={optionalWhenLazy(autoMemoryEnabled, () => 'true')}
                  >
                    <DatabaseIcon size={14} />
                    <ComposerMenuItemBody
                      label={t('memory.autoMemoryLabel')}
                      help={t('memory.autoMemoryHint')}
                    />
                    <Switch
                      size="sm"
                      tone="neutral"
                      checked={autoMemoryEnabled}
                      disabled={disabled}
                      onCheckedChange={updateAutoMemoryEnabled}
                      className={styles.composerMenuSwitch}
                    />
                  </div>
                ) : null
              case 'tool-surface':
                return showToolSurfaceControl ? (
                  <Button
                    variant="ghost"
                    size="block"
                    {...menu.getSubmenuTriggerProps<HTMLButtonElement>('tool-surface', {
                      className: menu.classes.item,
                    })}
                    disabled={disabled}
                  >
                    <WrenchIcon size={14} />
                    <ComposerMenuItemBody
                      label={t('chat.composerToolSurface')}
                      help={t('chat.composerToolSurfaceHint')}
                    />
                    <SubmenuDisclosureIcon size={12} className={menu.classes.disclosure} />
                  </Button>
                ) : null
              case 'run-profile':
                return showRunProfileControl ? (
                  <Button
                    variant="ghost"
                    size="block"
                    {...menu.getSubmenuTriggerProps<HTMLButtonElement>('run-profile', {
                      className: menu.classes.item,
                    })}
                    disabled={disabled}
                  >
                    <SlidersHorizontalIcon size={14} />
                    <ComposerMenuItemBody
                      label={t('chat.composerRunProfile')}
                      help={t('chat.composerRunProfileHint')}
                    />
                    <SubmenuDisclosureIcon size={12} className={menu.classes.disclosure} />
                  </Button>
                ) : null
              case 'permissions':
                return showPermissionControl ? (
                  <Button
                    variant="ghost"
                    size="block"
                    {...menu.getSubmenuTriggerProps<HTMLButtonElement>('permissions', {
                      className: menu.classes.item,
                    })}
                    disabled={disabled}
                  >
                    <ShieldCheckIcon size={14} />
                    <ComposerMenuItemBody
                      label={t('chat.composerPermissions')}
                      help={t('chat.composerPermissionsHint')}
                    />
                    <SubmenuDisclosureIcon size={12} className={menu.classes.disclosure} />
                  </Button>
                ) : null
              case 'plugins':
                return showPluginsSubmenu ? (
                  <Button
                    variant="ghost"
                    size="block"
                    {...menu.getSubmenuTriggerProps<HTMLButtonElement>('plugins', {
                      className: menu.classes.item,
                    })}
                    disabled={disabled}
                  >
                    <PuzzlePieceIcon size={14} />
                    <ComposerMenuItemBody
                      label={t('chat.composerPlugins')}
                      help={t('chat.composerPluginsHint')}
                    />
                    <SubmenuDisclosureIcon size={12} className={menu.classes.disclosure} />
                  </Button>
                ) : null
              case 'skills':
                return showSkillsSubmenu ? (
                  <Button
                    variant="ghost"
                    size="block"
                    {...menu.getSubmenuTriggerProps<HTMLButtonElement>('skills', {
                      className: menu.classes.item,
                    })}
                    disabled={disabled}
                  >
                    <FileCodeIcon size={14} />
                    <Text className={menu.classes.itemLabel}>{t('chat.composerSkills')}</Text>
                    <SubmenuDisclosureIcon size={12} className={menu.classes.disclosure} />
                  </Button>
                ) : null
              case 'tests':
                return showTestsSubmenu ? (
                  <Button
                    variant="ghost"
                    size="block"
                    {...menu.getSubmenuTriggerProps<HTMLButtonElement>('tests', {
                      className: menu.classes.item,
                    })}
                    disabled={disabled}
                  >
                    <FlaskIcon size={14} />
                    <ComposerMenuItemBody
                      label={t('chat.composerTests')}
                      help={t('chat.composerTestsHint')}
                    />
                    <SubmenuDisclosureIcon size={12} className={menu.classes.disclosure} />
                  </Button>
                ) : null
              default:
                return null
            }
          }

          return (
          <>
          <div {...menu.getPrimaryPanelProps()}>
            {COMPOSER_PRIMARY_PANEL_SLOT_ORDER.map((slot) => {
              const node = primaryPanelSlotNode(slot)
              return !isPresent(node) ? null : <Fragment key={slot}>{node}</Fragment>
            })}
          </div>

          {showQuickPromptsSubmenu && activeSubmenuId === 'quick-prompts' && (
            <BusinessCascadingSubmenuSection
              menu={menu}
              submenuWidth="18rem"
              header={t('chat.composerQuickPromptCount', { count: quickPrompts.length })}
            >
              {quickPrompts.map((option) => (
                <BusinessCascadingMenuItem
                  menu={menu}
                  key={option.id}
                  title={option.description || option.title}
                  onClick={() => handleSelectQuickPrompt(option)}
                  disabled={disabled}
                >
                  <span className={menu.classes.icon}>
                    <ChatsCircleIcon size={13} weight="fill" />
                  </span>
                  <Text className={menu.classes.itemLabel}>{option.title}</Text>
                </BusinessCascadingMenuItem>
              ))}
            </BusinessCascadingSubmenuSection>
          )}

          {activeSubmenuId === 'tests' && !!manualTestPrompts.length && (
            <BusinessCascadingSubmenuSection
              menu={menu}
              submenuWidth="18rem"
              header={t('chat.composerTestCount', { count: manualTestPrompts.length })}
            >
              {manualTestPrompts.map((option) => (
                <BusinessCascadingMenuItem
                  menu={menu}
                  key={option.id}
                  title={option.description || option.title}
                  onClick={() => handleSelectManualTestPrompt(option)}
                  disabled={disabled}
                >
                  <span className={menu.classes.icon}>{getManualTestPromptIcon(option.id)}</span>
                  <Text className={menu.classes.itemLabel}>{option.title}</Text>
                </BusinessCascadingMenuItem>
              ))}
            </BusinessCascadingSubmenuSection>
          )}

          {showThinkingDepthControl && activeSubmenuId === 'thinking-depth' && (
            <BusinessCascadingSubmenuSection
              menu={menu}
              submenuWidth="13rem"
              header={t('settings.thinkingDepthLabel')}
            >
              {thinkingDepthOptions.map((option) => {
                const selected = option.value === thinkingDepth

                return (
                  <BusinessCascadingMenuItem
                    menu={menu}
                    key={option.value}
                    selected={selected}
                    onClick={() => {
                      updateThinkingDepth(option.value)
                      menu.close()
                    }}
                    disabled={disabled}
                  >
                    <Text className={menu.classes.itemLabel}>{option.label}</Text>
                  </BusinessCascadingMenuItem>
                )
              })}
            </BusinessCascadingSubmenuSection>
          )}

          {showPermissionControl && activeSubmenuId === 'permissions' && (
            <BusinessCascadingSubmenuSection
              menu={menu}
              submenuWidth="15rem"
              header={t('chat.composerPermissions')}
            >
              {permissionOptions.map((option) => {
                const selected = option.value === permissionApprovalMode

                return (
                  <BusinessCascadingMenuItem
                    menu={menu}
                    key={option.value}
                    selected={selected}
                    title={option.title}
                    onClick={() => {
                      handlePermissionSelect(option.value, menu.close)
                    }}
                    disabled={disabled}
                  >
                    <Text
                      className={menu.classes.itemLabel}
                      style={
                        optionalWhenLazy(option.value === 'full-access', () => ({ color: 'var(--destructive)' }))
                      }
                    >
                      {option.label}
                    </Text>
                  </BusinessCascadingMenuItem>
                )
              })}
            </BusinessCascadingSubmenuSection>
          )}

          {showToolSurfaceControl && activeSubmenuId === 'tool-surface' && (
            <BusinessCascadingSubmenuSection
              menu={menu}
              submenuWidth="15rem"
              header={t('chat.composerToolSurface')}
            >
              {ToolSurfaceProfileIds.map((profile) => {
                const selected = profile === toolSurfaceProfile
                const labelKey = `chat.composerToolSurface_${profile}` as MessageKey
                const hintKey = `chat.composerToolSurface_${profile}_hint` as MessageKey

                return (
                  <BusinessCascadingMenuItem
                    menu={menu}
                    key={profile}
                    selected={selected}
                    title={t(hintKey)}
                    onClick={() => {
                      updateToolSurfaceProfile(profile)
                      menu.close()
                    }}
                    disabled={disabled}
                  >
                    <Text className={menu.classes.itemLabel}>{t(labelKey)}</Text>
                  </BusinessCascadingMenuItem>
                )
              })}
            </BusinessCascadingSubmenuSection>
          )}

          {showRunProfileControl && activeSubmenuId === 'run-profile' && (
            <BusinessCascadingSubmenuSection
              menu={menu}
              submenuWidth="15rem"
              header={t('chat.composerRunProfile')}
            >
              {RunProfileSelectionIds.map((profile) => {
                const selected = profile === runProfile
                const labelKey = `chat.composerRunProfile_${profile}` as MessageKey
                const hintKey = `chat.composerRunProfile_${profile}_hint` as MessageKey

                return (
                  <BusinessCascadingMenuItem
                    menu={menu}
                    key={profile}
                    selected={selected}
                    title={t(hintKey)}
                    onClick={() => {
                      updateRunProfile(profile)
                      menu.close()
                    }}
                    disabled={disabled}
                  >
                    <Text className={menu.classes.itemLabel}>{t(labelKey)}</Text>
                  </BusinessCascadingMenuItem>
                )
              })}
            </BusinessCascadingSubmenuSection>
          )}

          {showSkillsSubmenu && activeSubmenuId === 'skills' && (
            <BusinessCascadingSubmenuSection
              menu={menu}
              submenuWidth="var(--chat-input-menu-skill-width)"
              header={t('chat.composerSkillCount', { count: availableSkills.length })}
            >
              {availableSkills.map((skill) => {
                const selected = selectedSkillIdSet.has(skill.id)

                return (
                  <BusinessCascadingMenuItem
                    menu={menu}
                    key={skill.id}
                    data-skill-item="true"
                    selected={selected}
                    title={skill.description || skill.label}
                    onClick={() => updateSelectedSkill(skill.id, !selected)}
                    disabled={disabled}
                  >
                    <span className={menu.classes.icon}>
                      <FileCodeIcon size={13} weight="fill" />
                    </span>
                    <Text className={menu.classes.itemLabel}>{skill.label}</Text>
                  </BusinessCascadingMenuItem>
                )
              })}
            </BusinessCascadingSubmenuSection>
          )}

          {showPromptFeatureToggles && activeSubmenuId === 'plugins' && (
            <BusinessCascadingSubmenuSection
              menu={menu}
              className={
                optionalWhen((composerOfficeDetailOpen || browserControlDetailOpen), menu.classes.allowOverflowPanel)
              }
              header={t('chat.composerPluginCount')}
            >
              {ChatPromptFeatureOptions.map((option) => {
                const Icon = option.icon
                const selected =
                  option.id === 'office'
                    ? hasOfficeFeatureSelected
                    : selectedPromptFeatures.has(option.id)

                return (
                  <BusinessCascadingMenuItem
                    menu={menu}
                    key={option.id}
                    data-plugin-id={option.id}
                    selected={selected}
                    icon={
                      <span className={menu.classes.icon}>
                        <Icon size={14} weight="fill" />
                      </span>
                    }
                    label={t(option.labelKey)}
                    onPointerEnter={() => {
                      setComposerOfficeDetailOpen(option.id === 'office')
                      setBrowserControlDetailOpen(option.id === 'browser')
                    }}
                    onClick={() => handleTogglePluginFeature(option.id)}
                    disabled={disabled}
                    trailing={
                      optionalWhenLazy((option.id === 'office' || option.id === 'browser'), () => (
                      <SubmenuDisclosureIcon size={12} className={menu.classes.disclosure} />
                      ))
                    }
                  />
                )
              })}
              {composerOfficeDetailOpen && (
                <BusinessCascadingSubmenuSection
                  menu={menu}
                  className={menu.classes.nestedSubmenuPanel}
                  placementLevel={2}
                  submenuWidth="11rem"
                  header={t('chat.composerPluginOfficeIncludes')}
                >
                  {OfficePromptFeatureOptions.map((option) => {
                    const Icon = option.icon
                    const selected = option.featureIds.some((featureId: ChatPromptFeatureId) =>
                      selectedPromptFeatures.has(featureId)
                    )
                    const selectedViaAll = selectedPromptFeatures.has('office')
                    const active = selected || selectedViaAll

                    return (
                      <BusinessCascadingMenuItem
                        key={option.id}
                        menu={menu}
                        data-plugin-id={option.id}
                        selected={active}
                        onClick={(event) => {
                          event.stopPropagation()
                          updatePromptFeatureGroup(option, selectedViaAll || !selected)
                        }}
                        disabled={disabled}
                      >
                        <span className={menu.classes.icon}>
                          <Icon size={13} weight="fill" />
                        </span>
                        <Text className={menu.classes.itemLabel}>{t(option.labelKey)}</Text>
                      </BusinessCascadingMenuItem>
                    )
                  })}
                </BusinessCascadingSubmenuSection>
              )}
              {browserControlDetailOpen && (
                <BusinessCascadingSubmenuSection
                  menu={menu}
                  className={menu.classes.nestedSubmenuPanel}
                  placementLevel={2}
                  submenuWidth="12rem"
                  header={t('chat.composerBrowserControlModeTitle')}
                  onPointerEnter={() => setBrowserControlDetailOpen(true)}
                >
                  {BrowserControlModeOptions.map((option) => (
                    <BusinessCascadingMenuItem
                      key={option.value}
                      menu={menu}
                      selected={browserControlMode === option.value}
                      label={t(option.labelKey)}
                      onClick={(event) => {
                        event.stopPropagation()
                        updateBrowserControlMode(option.value)
                        menu.close()
                      }}
                      disabled={disabled}
                    />
                  ))}
                </BusinessCascadingSubmenuSection>
              )}
            </BusinessCascadingSubmenuSection>
          )}
          </>
          )
        }}
      </BusinessCascadingMenu>
      <SettingsPanelDialog
        open={fullAccessConfirmOpen}
        onOpenChange={setFullAccessConfirmOpen}
        title={t('chat.composerPermissionFullAccessConfirmTitle')}
        description={t('chat.composerPermissionFullAccessConfirmDescription')}
        chroming="soft"
        size="md"
        footer={
          <>
            <Button variant="outline" size="sm" onClick={() => setFullAccessConfirmOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="destructive" size="sm" onClick={confirmFullAccess}>
              {t('chat.composerPermissionFullAccessConfirmAction')}
            </Button>
          </>
        }
      >
        {null}
      </SettingsPanelDialog>
    </>
  )
}
