import React, { Fragment, useState } from 'react'
import {
  CaretDownIcon,
  CaretRightIcon,
  CheckIcon,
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
  UsersThreeIcon,
} from '@phosphor-icons/react'
import type { CSSProperties, ReactElement, ReactNode } from 'react'

import {
  BubbleTooltip,
  Button,
  CascadingMenu,
  type CascadingMenuRenderProps,
  type CascadingMenuSubmenuLayout,
  IconButton,
  SettingsPanelDialog,
  Switch,
  Text,
} from '@velaros/ui-foundation'

import type {
  AgentExperienceMode,
  ChatPromptFeatureId,
  SessionPermissionApprovalMode,
  ThinkingDepth,
} from '@shared/types'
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

function ComposerAddMenuSubmenuSection({
  menu,
  submenuWidth,
  header,
  hideHeader,
  children,
}: {
  menu: CascadingMenuRenderProps
  submenuWidth: string
  header: ReactNode
  /** inline 堆叠在主项下方时，标题与触发行重复，由主面板承担语义 */
  hideHeader?: boolean
  children: ReactNode
}): ReactElement {
  return (
    <div
      {...menu.getSubmenuPanelProps({
        style: {
          '--cascading-menu-submenu-width': submenuWidth,
        } as CSSProperties,
      })}
    >
      {!hideHeader ? <div className={menu.classes.header}>{header}</div> : null}
      <div className={menu.classes.sectionList}>{children}</div>
    </div>
  )
}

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
  /** flyout 表示面板向右展开；inline 表示堆叠在主菜单下方。 */
  submenuLayout?: CascadingMenuSubmenuLayout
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
  showPermissionControl: boolean
  agentExperienceMode: AgentExperienceMode
  teamModeAvailable: boolean
  teamModeUnavailableReason?: string
  thinkingDepth: ThinkingDepth
  thinkingDepthOptions: Array<{ value: ThinkingDepth; label: string }>
  permissionApprovalMode: SessionPermissionApprovalMode
  updateAgentExperienceMode: (mode: AgentExperienceMode) => void
  updatePermissionApprovalMode: (mode: SessionPermissionApprovalMode) => void
  updateThinkingDepth: (strategy: ThinkingDepth) => void
}

export interface ComposerAddMenuFeaturesProps {
  showPromptFeatureToggles: boolean
  showPluginsSubmenu: boolean
  showSkillsSubmenu: boolean
  showTestsSubmenu: boolean
  composerOfficeDetailOpen: boolean
  setComposerOfficeDetailOpen: (open: boolean) => void
  selectedPromptFeatures: ReadonlySet<ChatPromptFeatureId>
  hasOfficeFeatureSelected: boolean
  availableSkills: ChatInputSkillOption[]
  manualTestPrompts: ChatInputManualTestPromptOption[]
  selectedSkillIdSet: ReadonlySet<string>
  updatePromptFeature: (feature: ChatPromptFeatureId, enabled: boolean) => void
  updatePromptFeatureGroup: (option: ChatInputPromptFeatureGroupOption, enabled: boolean) => void
  updateSelectedSkill: (skillId: string, enabled: boolean) => void
  handleTogglePluginFeature: (feature: ChatPromptFeatureId) => void
  handleSelectManualTestPrompt: (option: ChatInputManualTestPromptOption) => void
}

export interface ComposerAddMenuProps {
  chrome: ComposerAddMenuChromeProps
  menu: ComposerAddMenuMenuProps
  attachments: ComposerAddMenuAttachmentsProps
  execution: ComposerAddMenuExecutionProps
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
    submenuLayout = 'flyout',
  },
  attachments: { showAddFilesItem, onSelectFilesClick },
  execution: {
    showExecutionModeControl,
    showPermissionControl,
    agentExperienceMode,
    teamModeAvailable,
    teamModeUnavailableReason,
    thinkingDepth,
    thinkingDepthOptions,
    permissionApprovalMode,
    updateAgentExperienceMode,
    updatePermissionApprovalMode,
    updateThinkingDepth,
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
    composerOfficeDetailOpen,
    setComposerOfficeDetailOpen,
    selectedPromptFeatures,
    hasOfficeFeatureSelected,
    availableSkills,
    manualTestPrompts,
    selectedSkillIdSet,
    updatePromptFeature,
    updatePromptFeatureGroup,
    updateSelectedSkill,
    handleTogglePluginFeature,
    handleSelectManualTestPrompt,
  },
}: ComposerAddMenuProps): ReactElement {
  const [fullAccessConfirmOpen, setFullAccessConfirmOpen] = useState(false)
  const isInlineSubmenus = submenuLayout === 'inline'
  const SubmenuDisclosureIcon = isInlineSubmenus ? CaretDownIcon : CaretRightIcon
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

  return (
    <>
      <CascadingMenu
        open={menuOpen}
        onOpenChange={onMenuOpenChange}
        activeSubmenuId={activeSubmenuId}
        onActiveSubmenuChange={onActiveSubmenuChangeFromCascading}
        onCloseSubmenus={onCloseSubmenus}
        anchorClassName={styles.composerMenuAnchor}
        className={styles.composerMenuContent}
        submenuLayout={submenuLayout}
        side="top"
        align="start"
        sideOffset={8}
        submenuAlign="bottom"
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
                    data-selected={selectedPromptFeatures.has('plan') ? 'true' : undefined}
                  >
                    <ListChecksIcon size={14} />
                    <Text className={menu.classes.itemLabel}>{t('chat.composerPlanMode')}</Text>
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
              case 'team':
                return showExecutionModeControl ? (
                  <div
                    {...menu.getLeafItemProps<HTMLDivElement>({
                      className: menu.classes.item,
                      title: agentExperienceTitle,
                    })}
                    aria-disabled={!teamModeAvailable && agentExperienceMode !== 'team'}
                    data-selected={agentExperienceMode === 'team' ? 'true' : undefined}
                  >
                    <UsersThreeIcon size={14} />
                    <Text className={menu.classes.itemLabel}>{t('settings.agentExperienceTeam')}</Text>
                    <Switch
                      size="sm"
                      tone="neutral"
                      checked={agentExperienceMode === 'team'}
                      disabled={disabled || (!teamModeAvailable && agentExperienceMode !== 'team')}
                      onCheckedChange={(checked) => {
                        if (checked && !teamModeAvailable) {
                          return
                        }

                        updateAgentExperienceMode(checked ? 'team' : 'solo')
                      }}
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
                    data-selected={isOrchestratorModeActive ? 'true' : undefined}
                  >
                    <FlowArrowIcon size={14} />
                    <Text className={menu.classes.itemLabel}>{t('chat.composerOrchestratorMode')}</Text>
                    <BubbleTooltip
                      content={t('chat.composerOrchestratorModeHint')}
                      ariaLabel={t('chat.composerOrchestratorModeHint')}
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
                        <QuestionMarkIcon size={11} weight="bold" />
                      </span>
                    </BubbleTooltip>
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
                return showExecutionModeControl ? (
                  <Button
                    variant="ghost"
                    size="block"
                    {...menu.getSubmenuTriggerProps<HTMLButtonElement>('thinking-depth', {
                      className: menu.classes.item,
                    })}
                    disabled={disabled}
                  >
                    <SlidersHorizontalIcon size={14} />
                    <Text className={menu.classes.itemLabel}>{t('settings.thinkingDepthLabel')}</Text>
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
                    <Text className={menu.classes.itemLabel}>{t('chat.composerPermissions')}</Text>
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
                    <Text className={menu.classes.itemLabel}>{t('chat.composerPlugins')}</Text>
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
                    <Text className={menu.classes.itemLabel}>{t('chat.composerTests')}</Text>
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

          {activeSubmenuId === 'tests' && !!manualTestPrompts.length && (
            <ComposerAddMenuSubmenuSection
              menu={menu}
              submenuWidth={isInlineSubmenus ? '100%' : '18rem'}
              hideHeader={isInlineSubmenus}
              header={t('chat.composerTestCount', { count: manualTestPrompts.length })}
            >
              {manualTestPrompts.map((option) => (
                <Button
                  variant="ghost"
                  size="block"
                  key={option.id}
                  className={menu.classes.item}
                  title={option.description || option.title}
                  onClick={() => handleSelectManualTestPrompt(option)}
                  disabled={disabled}
                >
                  <span className={menu.classes.icon}>{getManualTestPromptIcon(option.id)}</span>
                  <Text className={menu.classes.itemLabel}>{option.title}</Text>
                </Button>
              ))}
            </ComposerAddMenuSubmenuSection>
          )}

          {showExecutionModeControl && activeSubmenuId === 'thinking-depth' && (
            <ComposerAddMenuSubmenuSection
              menu={menu}
              submenuWidth={isInlineSubmenus ? '100%' : '13rem'}
              hideHeader={isInlineSubmenus}
              header={t('settings.thinkingDepthLabel')}
            >
              {thinkingDepthOptions.map((option) => {
                const selected = option.value === thinkingDepth

                return (
                  <Button
                    variant="ghost"
                    size="block"
                    key={option.value}
                    className={menu.classes.item}
                    data-selected={selected ? 'true' : undefined}
                    onClick={() => {
                      updateThinkingDepth(option.value)
                      menu.close()
                    }}
                    disabled={disabled}
                  >
                    <Text className={menu.classes.itemLabel}>{option.label}</Text>
                    {selected && <CheckIcon size={10} className={menu.classes.check} />}
                  </Button>
                )
              })}
            </ComposerAddMenuSubmenuSection>
          )}

          {showPermissionControl && activeSubmenuId === 'permissions' && (
            <ComposerAddMenuSubmenuSection
              menu={menu}
              submenuWidth={isInlineSubmenus ? '100%' : '15rem'}
              hideHeader={isInlineSubmenus}
              header={t('chat.composerPermissions')}
            >
              {permissionOptions.map((option) => {
                const selected = option.value === permissionApprovalMode

                return (
                  <Button
                    variant="ghost"
                    size="block"
                    key={option.value}
                    className={menu.classes.item}
                    data-selected={selected ? 'true' : undefined}
                    title={option.title}
                    onClick={() => {
                      handlePermissionSelect(option.value, menu.close)
                    }}
                    disabled={disabled}
                  >
                    <Text
                      className={menu.classes.itemLabel}
                      style={
                        option.value === 'full-access'
                          ? ({ color: 'var(--destructive)' } as CSSProperties)
                          : undefined
                      }
                    >
                      {option.label}
                    </Text>
                    {selected && <CheckIcon size={10} className={menu.classes.check} />}
                  </Button>
                )
              })}
            </ComposerAddMenuSubmenuSection>
          )}

          {showSkillsSubmenu && activeSubmenuId === 'skills' && (
            <ComposerAddMenuSubmenuSection
              menu={menu}
              submenuWidth={isInlineSubmenus ? '100%' : 'var(--chat-input-menu-skill-width)'}
              hideHeader={isInlineSubmenus}
              header={t('chat.composerSkillCount', { count: availableSkills.length })}
            >
              {availableSkills.map((skill) => {
                const selected = selectedSkillIdSet.has(skill.id)

                return (
                  <Button
                    variant="ghost"
                    size="block"
                    key={skill.id}
                    className={menu.classes.item}
                    data-skill-item="true"
                    data-selected={selected ? 'true' : undefined}
                    title={skill.description || skill.label}
                    onClick={() => updateSelectedSkill(skill.id, !selected)}
                    disabled={disabled}
                  >
                    <span className={menu.classes.icon}>
                      <FileCodeIcon size={13} weight="fill" />
                    </span>
                    <Text className={menu.classes.itemLabel}>{skill.label}</Text>
                    {selected && <CheckIcon size={10} className={menu.classes.check} />}
                  </Button>
                )
              })}
            </ComposerAddMenuSubmenuSection>
          )}

          {showPromptFeatureToggles && activeSubmenuId === 'plugins' && (
            <div
              {...menu.getSubmenuPanelProps({
                className: composerOfficeDetailOpen ? menu.classes.allowOverflowPanel : undefined,
              })}
            >
              {!isInlineSubmenus ? (
                <div className={menu.classes.header}>{t('chat.composerPluginCount')}</div>
              ) : null}
              {ChatPromptFeatureOptions.map((option) => {
                const Icon = option.icon
                const selected =
                  option.id === 'office'
                    ? hasOfficeFeatureSelected
                    : selectedPromptFeatures.has(option.id)

                return (
                  <Button
                    variant="ghost"
                    size="block"
                    key={option.id}
                    className={menu.classes.item}
                    data-plugin-id={option.id}
                    data-selected={selected ? 'true' : undefined}
                    onPointerEnter={() => setComposerOfficeDetailOpen(option.id === 'office')}
                    onClick={() => handleTogglePluginFeature(option.id)}
                    disabled={disabled}
                  >
                    <span className={menu.classes.icon}>
                      <Icon size={14} weight="fill" />
                    </span>
                    <Text className={menu.classes.itemLabel}>{t(option.labelKey)}</Text>
                    {selected && <CheckIcon size={11} className={menu.classes.check} />}
                    {option.id === 'office' && (
                      <SubmenuDisclosureIcon size={12} className={menu.classes.disclosure} />
                    )}
                  </Button>
                )
              })}
              {composerOfficeDetailOpen && (
                <div
                  {...menu.getSubmenuPanelProps({
                    className: menu.classes.nestedSubmenuPanel,
                    style: {
                      '--cascading-menu-submenu-width': isInlineSubmenus ? '100%' : '11rem',
                    } as CSSProperties,
                  })}
                >
                  {!isInlineSubmenus ? (
                    <div className={menu.classes.header}>
                      {t('chat.composerPluginOfficeIncludes')}
                    </div>
                  ) : null}
                  <div className={menu.classes.sectionList}>
                    {OfficePromptFeatureOptions.map((option) => {
                      const Icon = option.icon
                      const selected = option.featureIds.some((featureId: ChatPromptFeatureId) =>
                        selectedPromptFeatures.has(featureId)
                      )
                      const selectedViaAll = selectedPromptFeatures.has('office')
                      const active = selected || selectedViaAll

                      return (
                        <Button
                          key={option.id}
                          variant="ghost"
                          size="block"
                          className={menu.classes.item}
                          data-plugin-id={option.id}
                          data-selected={active ? 'true' : undefined}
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
                          {active && <CheckIcon size={10} className={menu.classes.check} />}
                        </Button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
          </>
          )
        }}
      </CascadingMenu>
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
