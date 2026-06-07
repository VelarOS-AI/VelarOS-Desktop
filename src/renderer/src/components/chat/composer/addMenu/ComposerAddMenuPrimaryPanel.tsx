import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Switch } from '@velaros/ui/primitives/forms/Switch'
import {
  ChatsCircleIcon,
  DatabaseIcon,
  FileCodeIcon,
  FlaskIcon,
  FlowArrowIcon,
  ListChecksIcon,
  PaperclipIcon,
  PuzzlePieceIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  TargetIcon,
  TreeStructureIcon,
} from '@phosphor-icons/react'
import { Fragment, type ComponentType, type ReactElement, type ReactNode } from 'react'

import type { BusinessCascadingMenuRenderProps } from '@components/business/menu'
import type { MessageKey } from '@/i18n'
import {
  COMPOSER_PRIMARY_PANEL_SLOT_ORDER,
  type ComposerPrimaryPanelSlotId,
} from '../composerPrimaryPanelOrder'
import { ComposerMenuItemBody } from './ComposerMenuItemChrome'
import type {
  ComposerAddMenuAttachmentsProps,
  ComposerAddMenuExecutionProps,
  ComposerAddMenuFeaturesProps,
  ComposerAddMenuOrchestratorProps,
  ComposerAddMenuRunProfileProps,
} from './composerAddMenu.types'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

export interface ComposerAddMenuPrimaryPanelProps {
  menu: BusinessCascadingMenuRenderProps
  disabled: boolean
  t: (key: MessageKey, params?: Record<string, string | number>) => string
  SubmenuDisclosureIcon: ComponentType<{ size?: number; className?: string }>
  attachments: ComposerAddMenuAttachmentsProps
  execution: ComposerAddMenuExecutionProps
  runProfile: ComposerAddMenuRunProfileProps
  orchestrator: ComposerAddMenuOrchestratorProps
  features: ComposerAddMenuFeaturesProps
}

export function ComposerAddMenuPrimaryPanel({
  menu,
  disabled,
  t,
  SubmenuDisclosureIcon,
  attachments: { showAddFilesItem, onSelectFilesClick },
  execution: {
    showAutoMemoryControl,
    showGoalModeControl,
    showWorkspaceSandboxControl,
    showPermissionControl,
    autoMemoryEnabled,
    goalMode,
    workspaceSandboxEnabled,
    updateAutoMemoryEnabled,
    updateGoalMode,
    updateWorkspaceSandboxEnabled,
  },
  runProfile: { showRunProfileControl },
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
    selectedPromptFeatures,
    updatePromptFeature,
  },
}: ComposerAddMenuPrimaryPanelProps): ReactElement {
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
      case 'goal-mode':
        return showGoalModeControl ? (
          <div
            {...menu.getLeafItemProps<HTMLDivElement>({
              className: menu.classes.item,
            })}
            data-plugin-id="goal-mode"
            data-selected={optionalWhenLazy(goalMode, () => 'true')}
          >
            <TargetIcon size={14} />
            <ComposerMenuItemBody
              label={t('chat.composerGoalMode')}
              help={t('chat.composerGoalModeHint')}
            />
            <Switch
              size="sm"
              tone="neutral"
              checked={goalMode}
              disabled={disabled}
              onCheckedChange={(checked) => updateGoalMode(checked)}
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
      case 'workspace-sandbox':
        return showWorkspaceSandboxControl ? (
          <div
            {...menu.getLeafItemProps<HTMLDivElement>({
              className: menu.classes.item,
            })}
            data-selected={optionalWhenLazy(workspaceSandboxEnabled, () => 'true')}
          >
            <TreeStructureIcon size={14} />
            <ComposerMenuItemBody
              label={t('chat.composerWorkspaceSandbox')}
              help={t('chat.composerWorkspaceSandboxHint')}
            />
            <Text className={styles.composerMenuExperimentalBadge}>
              {t('chat.composerExperimentalBadge')}
            </Text>
            <Switch
              size="sm"
              tone="neutral"
              checked={workspaceSandboxEnabled}
              disabled={disabled}
              onCheckedChange={(checked) => updateWorkspaceSandboxEnabled(checked)}
              className={styles.composerMenuSwitch}
            />
          </div>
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
    <div {...menu.getPrimaryPanelProps()}>
      {COMPOSER_PRIMARY_PANEL_SLOT_ORDER.map((slot) => {
        const node = primaryPanelSlotNode(slot)
        return !isPresent(node) ? null : <Fragment key={slot}>{node}</Fragment>
      })}
    </div>
  )
}
