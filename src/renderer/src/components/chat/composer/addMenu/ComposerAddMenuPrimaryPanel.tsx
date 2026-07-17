import { type ComponentType, Fragment, type ReactElement, type ReactNode } from 'react'
import {
  ChatsCircleIcon,
  CodeIcon,
  FileCodeIcon,
  ListChecksIcon,
  NotePencilIcon,
  PaperclipIcon,
  PuzzlePieceIcon,
  TargetIcon,
  TerminalWindowIcon,
} from '@phosphor-icons/react'

import { cn } from '@velaros/ui/lib/cn'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Text } from '@velaros/ui/primitives/display/Text'

import type { BusinessCascadingMenuRenderProps } from '@components/business/menu'
import type { MessageKey } from '@/i18n'

import {
  COMPOSER_PRIMARY_PANEL_SLOT_ORDER,
  type ComposerPrimaryPanelSlotId,
} from '../composerPrimaryPanelOrder'

import type {
  ComposerAddMenuAttachmentsProps,
  ComposerAddMenuFeaturesProps,
} from './composerAddMenu.types'
import { ComposerMenuItemBody } from './ComposerMenuItemChrome'

import styles from '@/styles/components/chat/composer/ChatInput.module.css'

export interface ComposerAddMenuPrimaryPanelProps {
  menu: BusinessCascadingMenuRenderProps
  disabled: boolean
  t: (key: MessageKey, params?: Record<string, string | number>) => string
  SubmenuDisclosureIcon: ComponentType<{ size?: number; className?: string }>
  attachments: ComposerAddMenuAttachmentsProps
  features: ComposerAddMenuFeaturesProps
}

export function ComposerAddMenuPrimaryPanel({
  menu,
  disabled,
  t,
  SubmenuDisclosureIcon,
  attachments: { showAddFilesItem, onSelectFilesClick },
  features: {
    showSkillsSubmenu,
    showQuickPromptsSubmenu,
    showPluginsSubmenu,
    canTogglePlanFeature,
    planModeActive,
    updatePlanMode,
    canToggleProposalFeature,
    proposalModeActive,
    updateProposalMode,
    canToggleHtmlArtifacts,
    htmlArtifactsActive,
    updateHtmlArtifacts,
    canToggleWorkbenchEditorControl = false,
    workbenchEditorControlActive = false,
    updateWorkbenchEditorControl,
    canToggleGoalMode,
    goalModeActive,
    updateGoalMode,
  },
}: ComposerAddMenuPrimaryPanelProps): ReactElement {
  function primaryPanelSlotNode(slot: ComposerPrimaryPanelSlotId): ReactNode {
    switch (slot) {
      case 'quick-prompts':
        return (
          showQuickPromptsSubmenu && (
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
          )
        )
      case 'attachments':
        return (
          showAddFilesItem && (
            <Button
              variant="ghost"
              size="block"
              data-tour-id="chat-html-artifact-toggle"
              {...menu.getLeafItemProps<HTMLButtonElement>({
                className: menu.classes.item,
              })}
              onClick={onSelectFilesClick}
              disabled={disabled}
            >
              <PaperclipIcon size={14} />
              <Text className={menu.classes.itemLabel}>{t('chat.composerAddFiles')}</Text>
            </Button>
          )
        )
      case 'plan':
        return (
          canTogglePlanFeature && (
            <Button
              variant="ghost"
              size="block"
              {...menu.getLeafItemProps<HTMLButtonElement>({
                className: menu.classes.item,
              })}
              aria-pressed={planModeActive}
              data-active={planModeActive}
              onClick={() => updatePlanMode(!planModeActive)}
              disabled={disabled}
            >
              <ListChecksIcon size={14} />
              <ComposerMenuItemBody
                label={t('chat.composerPlanMode')}
                help={t('chat.composerPlanModeHint')}
              />
              <ComposerMenuSwitchIndicator checked={planModeActive} />
            </Button>
          )
        )
      case 'proposal':
        return (
          canToggleProposalFeature && (
            <Button
              variant="ghost"
              size="block"
              {...menu.getLeafItemProps<HTMLButtonElement>({
                className: menu.classes.item,
              })}
              aria-pressed={proposalModeActive}
              data-active={proposalModeActive}
              onClick={() => updateProposalMode(!proposalModeActive)}
              disabled={disabled}
            >
              <NotePencilIcon size={14} />
              <ComposerMenuItemBody
                label={t('chat.composerProposalMode')}
                help={t('chat.composerProposalModeHint')}
              />
              <ComposerMenuSwitchIndicator checked={proposalModeActive} />
            </Button>
          )
        )
      case 'html-artifact':
        return (
          canToggleHtmlArtifacts && (
            <Button
              variant="ghost"
              size="block"
              {...menu.getLeafItemProps<HTMLButtonElement>({
                className: menu.classes.item,
              })}
              aria-pressed={htmlArtifactsActive}
              data-active={htmlArtifactsActive}
              onClick={() => updateHtmlArtifacts(!htmlArtifactsActive)}
              disabled={disabled}
            >
              <CodeIcon size={14} />
              <ComposerMenuItemBody
                label={t('chat.composerHtmlArtifacts')}
                help={t('chat.composerHtmlArtifactsHint')}
              />
              <ComposerMenuSwitchIndicator checked={htmlArtifactsActive} />
            </Button>
          )
        )
      case 'workbench-editor':
        return (
          canToggleWorkbenchEditorControl && (
            <Button
              variant="ghost"
              size="block"
              {...menu.getLeafItemProps<HTMLButtonElement>({
                className: menu.classes.item,
              })}
              aria-pressed={workbenchEditorControlActive}
              data-active={workbenchEditorControlActive}
              onClick={() => updateWorkbenchEditorControl?.(!workbenchEditorControlActive)}
              disabled={disabled}
            >
              <TerminalWindowIcon size={14} />
              <ComposerMenuItemBody
                label={t('chat.composerWorkbenchEditorControl')}
                help={t('chat.composerWorkbenchEditorControlHint')}
              />
              <ComposerMenuSwitchIndicator checked={workbenchEditorControlActive} />
            </Button>
          )
        )
      case 'goal':
        return (
          canToggleGoalMode && (
            <Button
              variant="ghost"
              size="block"
              {...menu.getLeafItemProps<HTMLButtonElement>({
                className: menu.classes.item,
              })}
              aria-pressed={goalModeActive}
              data-active={goalModeActive}
              onClick={() => updateGoalMode(!goalModeActive)}
              disabled={disabled}
            >
              <TargetIcon size={14} />
              <ComposerMenuItemBody
                label={t('chat.composerGoalMode')}
                help={t('chat.composerGoalModeHint')}
              />
              <ComposerMenuSwitchIndicator checked={goalModeActive} />
            </Button>
          )
        )
      case 'plugins':
        return (
          showPluginsSubmenu && (
            <Button
              variant="ghost"
              size="block"
              data-tour-id="chat-add-menu-plugins"
              {...menu.getSubmenuTriggerProps<HTMLButtonElement>('plugins', {
                className: menu.classes.item,
              })}
              disabled={disabled}
            >
              <PuzzlePieceIcon size={14} />
              <Text className={menu.classes.itemLabel}>{t('chat.composerPlugins')}</Text>
              <SubmenuDisclosureIcon size={12} className={menu.classes.disclosure} />
            </Button>
          )
        )
      case 'skills':
        return (
          showSkillsSubmenu && (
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
          )
        )
      default:
        return null
    }
  }

  return (
    <div
      {...menu.getPrimaryPanelProps()}
      data-tour-id="chat-add-menu"
      data-tour-include-menu-panels="true"
    >
      {COMPOSER_PRIMARY_PANEL_SLOT_ORDER.map((slot) => {
        const node = primaryPanelSlotNode(slot)
        return isPresent(node) && <Fragment key={slot}>{node}</Fragment>
      })}
    </div>
  )
}

function ComposerMenuSwitchIndicator({ checked }: { checked: boolean }): ReactElement {
  return (
    <span
      aria-hidden="true"
      data-slot="switch"
      data-state={checked ? 'checked' : 'unchecked'}
      className={cn(
        'velar-switch',
        'velar-switch-tone-default',
        'velar-switch-size-xs',
        styles.composerMenuSwitch
      )}
    >
      <span className="velar-switch-thumb" />
    </span>
  )
}
