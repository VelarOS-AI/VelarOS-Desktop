import { Text } from '@velaros/ui/primitives/display/Text'
import { Switch } from '@velaros/ui/primitives/forms/Switch'
import { ChatsCircleIcon, FileCodeIcon, FlowArrowIcon, PackageIcon } from '@phosphor-icons/react'
import type { ComponentType, ReactElement } from 'react'

import { RunProfileSelectionIds } from '@velaros/core/constants/runProfiles'
import type { ChatPromptFeatureId, SessionPermissionApprovalMode } from '@velaros/core/types'
import type { ComposerAddMenuPermissionOption } from '@hooks/chat/composer/useComposerAddMenuViewModel'
import {
  BusinessCascadingMenuItem,
  BusinessCascadingSubmenuSection,
  type BusinessCascadingMenuRenderProps,
} from '@components/business/menu'
import type { MessageKey } from '@/i18n'

import {
  ChatPromptFeatureOptions,
  getManualTestPromptIcon,
  OfficePromptFeatureOptions,
} from '../chatInputUtils'
import type { ComposerSubmenuId } from '../chatInputTypes'
import { BrowserControlModeOptions } from './ComposerMenuItemChrome'
import type {
  ComposerAddMenuExecutionProps,
  ComposerAddMenuFeaturesProps,
  ComposerAddMenuOrchestratorProps,
  ComposerAddMenuRunProfileProps,
} from './composerAddMenu.types'
import { ComposerMenuItemBody, ComposerMenuItemIcon } from './ComposerMenuItemChrome'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

export interface ComposerAddMenuSubmenuSectionsProps {
  menu: BusinessCascadingMenuRenderProps
  disabled: boolean
  t: (key: MessageKey, params?: Record<string, string | number>) => string
  SubmenuDisclosureIcon: ComponentType<{ size?: number; className?: string }>
  activeSubmenuId: Nullable<ComposerSubmenuId>
  execution: Pick<
    ComposerAddMenuExecutionProps,
    | 'showPermissionControl'
    | 'permissionApprovalMode'
    | 'showWorkspaceSandboxControl'
    | 'workspaceSandboxEnabled'
    | 'updateWorkspaceSandboxEnabled'
  >
  orchestrator: ComposerAddMenuOrchestratorProps
  runProfile: ComposerAddMenuRunProfileProps
  features: ComposerAddMenuFeaturesProps
  permissionOptions: ComposerAddMenuPermissionOption[]
  handlePermissionSelect: (mode: SessionPermissionApprovalMode, closeMenu: () => void) => void
  browserControlDetailOpen: boolean
  setBrowserControlDetailOpen: (open: boolean) => void
}

export function ComposerAddMenuSubmenuSections({
  menu,
  disabled,
  t,
  SubmenuDisclosureIcon,
  activeSubmenuId,
  execution: {
    showPermissionControl,
    permissionApprovalMode,
    showWorkspaceSandboxControl,
    workspaceSandboxEnabled,
    updateWorkspaceSandboxEnabled,
  },
  orchestrator: {
    showOrchestratorToggle,
    canUseExperimentalFeatures,
    isOrchestratorModeActive,
    updateOrchestratorMode,
  },
  runProfile: { showRunProfileControl, runProfile, updateRunProfile },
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
    updatePromptFeatureGroup,
    updateSelectedSkill,
    updateBrowserControlMode,
    handleTogglePluginFeature,
    handleSelectManualTestPrompt,
    handleSelectQuickPrompt,
  },
  permissionOptions,
  handlePermissionSelect,
  browserControlDetailOpen,
  setBrowserControlDetailOpen,
}: ComposerAddMenuSubmenuSectionsProps): ReactElement {
  const showExperimentalSubmenu = showOrchestratorToggle || showWorkspaceSandboxControl

  return (
    <>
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

      {showExperimentalSubmenu && activeSubmenuId === 'experimental' && (
        <BusinessCascadingSubmenuSection
          menu={menu}
          submenuWidth="18rem"
          header={t('chat.composerExperimentalFeatures')}
        >
          {showOrchestratorToggle ? (
            <div
              className={menu.classes.item}
              title={
                canUseExperimentalFeatures
                  ? t('chat.composerOrchestratorMode')
                  : t('chat.composerOrchestratorSoloOnly')
              }
              aria-disabled={!canUseExperimentalFeatures}
              data-plugin-id="orchestrator"
              data-selected={optionalWhenLazy(isOrchestratorModeActive, () => 'true')}
            >
              <ComposerMenuItemIcon icon={FlowArrowIcon} experimental />
              <ComposerMenuItemBody
                label={t('chat.composerOrchestratorMode')}
                help={t('chat.composerOrchestratorModeHint')}
                experimental
                experimentalLabel={t('chat.composerExperimentalBadge')}
              />
              <Switch
                size="sm"
                tone="neutral"
                checked={isOrchestratorModeActive}
                disabled={disabled || !canUseExperimentalFeatures}
                onCheckedChange={updateOrchestratorMode}
                className={styles.composerMenuSwitch}
              />
            </div>
          ) : null}
          {showWorkspaceSandboxControl ? (
            <div
              className={menu.classes.item}
              title={optionalWhenLazy(!canUseExperimentalFeatures, () =>
                t('chat.composerExperimentalExpandedOnly')
              )}
              aria-disabled={!canUseExperimentalFeatures}
              data-plugin-id="workspace-sandbox"
              data-selected={optionalWhenLazy(workspaceSandboxEnabled, () => 'true')}
            >
              <ComposerMenuItemIcon icon={PackageIcon} experimental />
              <ComposerMenuItemBody
                label={t('chat.composerWorkspaceSandbox')}
                help={t('chat.composerWorkspaceSandboxHint')}
                experimental
                experimentalLabel={t('chat.composerExperimentalBadge')}
              />
              <Switch
                size="sm"
                tone="neutral"
                checked={workspaceSandboxEnabled}
                disabled={disabled || !canUseExperimentalFeatures}
                onCheckedChange={(checked) => updateWorkspaceSandboxEnabled(checked)}
                className={styles.composerMenuSwitch}
              />
            </div>
          ) : null}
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
}
