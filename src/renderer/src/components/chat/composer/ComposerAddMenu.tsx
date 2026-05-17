import React from 'react'
import {
  CaretDownIcon,
  CaretRightIcon,
  CheckIcon,
  FileCodeIcon,
  FlaskIcon,
  ListChecksIcon,
  PaperclipIcon,
  PlusIcon,
  PuzzlePieceIcon,
  ShieldCheckIcon,
} from '@phosphor-icons/react'
import type { CSSProperties, ReactElement, ReactNode } from 'react'

import {
  Button,
  CascadingMenu,
  type CascadingMenuRenderProps,
  type CascadingMenuSubmenuLayout,
  cn,
  IconButton,
  Switch,
  Text,
} from '@velaros/ui-foundation'

import { type ChatPromptFeatureId } from '@shared/types'
import type { MessageKey } from '@/i18n/messages'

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

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

function ComposerAddMenuSubmenuSection({
  menu,
  submenuWidth,
  header,
  children,
}: {
  menu: CascadingMenuRenderProps
  submenuWidth: string
  header: ReactNode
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
      <div className={menu.classes.header}>{header}</div>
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
  activeSubmenuId: ComposerSubmenuId | null
  onActiveSubmenuChangeFromCascading: (submenuId: string | null) => void
  onCloseSubmenus: () => void
  /** `flyout`: panels open to the right. `inline`: stack below primary (compact chat / narrow popouts). */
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
  const isInlineSubmenus = submenuLayout === 'inline'
  const SubmenuDisclosureIcon = isInlineSubmenus ? CaretDownIcon : CaretRightIcon

  return (
    <CascadingMenu
      open={menuOpen}
      onOpenChange={onMenuOpenChange}
      activeSubmenuId={activeSubmenuId}
      onActiveSubmenuChange={onActiveSubmenuChangeFromCascading}
      onCloseSubmenus={onCloseSubmenus}
      anchorClassName={styles.composerMenuAnchor}
      className={cn(styles.composerMenuContent, isInlineSubmenus && styles.composerMenuContentInline)}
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
      {(menu) => (
        <>
          <div {...menu.getPrimaryPanelProps()}>
            {showAddFilesItem && (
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
            )}
            {showPromptFeatureToggles && (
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
            )}
            {showOrchestratorToggle && (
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
                <ShieldCheckIcon size={14} />
                <Text className={menu.classes.itemLabel}>{t('chat.composerOrchestratorMode')}</Text>
                <Switch
                  size="sm"
                  tone="neutral"
                  checked={isOrchestratorModeActive}
                  disabled={disabled || !canUseOrchestrator}
                  onCheckedChange={updateOrchestratorMode}
                  className={styles.composerMenuSwitch}
                />
              </div>
            )}
            {showPluginsSubmenu && (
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
            )}
            {showSkillsSubmenu && (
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
            )}
            {showTestsSubmenu && (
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
            )}
          </div>

          {activeSubmenuId === 'tests' && !!manualTestPrompts.length && (
            <ComposerAddMenuSubmenuSection
              menu={menu}
              submenuWidth={isInlineSubmenus ? '100%' : '18rem'}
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

          {showSkillsSubmenu && activeSubmenuId === 'skills' && (
            <ComposerAddMenuSubmenuSection
              menu={menu}
              submenuWidth={isInlineSubmenus ? '100%' : 'var(--chat-input-menu-skill-width)'}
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
              <div className={menu.classes.header}>{t('chat.composerPluginCount')}</div>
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
                  <div className={menu.classes.header}>
                    {t('chat.composerPluginOfficeIncludes')}
                  </div>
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
      )}
    </CascadingMenu>
  )
}
