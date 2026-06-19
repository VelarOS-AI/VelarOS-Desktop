import { type ComponentType, Fragment, type ReactElement, type ReactNode } from 'react'
import {
  ChatsCircleIcon,
  CodeIcon,
  FileCodeIcon,
  FlowArrowIcon,
  ListChecksIcon,
  PaperclipIcon,
  PuzzlePieceIcon,
  TargetIcon,
} from '@phosphor-icons/react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Switch } from '@velaros/ui/primitives/forms/Switch'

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
    canToggleHtmlArtifacts,
    htmlArtifactsActive,
    updateHtmlArtifacts,
    canToggleGoalMode,
    goalModeActive,
    updateGoalMode,
    canToggleOrchestratorMode,
    canUseOrchestratorMode,
    orchestratorModeActive,
    updateOrchestratorMode,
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
        return canTogglePlanFeature ? (
          <Button
            variant="ghost"
            size="block"
            {...menu.getLeafItemProps<HTMLButtonElement>({
              className: menu.classes.item,
            })}
            aria-pressed={planModeActive}
            data-active={planModeActive ? 'true' : 'false'}
            onClick={() => updatePlanMode(!planModeActive)}
            disabled={disabled}
          >
            <ListChecksIcon size={14} />
            <ComposerMenuItemBody
              label={t('chat.composerPlanMode')}
              help={t('chat.composerPlanModeHint')}
            />
            <Switch
              size="xs"
              checked={planModeActive}
              disabled={disabled}
              className={styles.composerMenuSwitch}
              onClick={(event) => event.stopPropagation()}
              onCheckedChange={updatePlanMode}
            />
          </Button>
        ) : null
      case 'html-artifact':
        return canToggleHtmlArtifacts ? (
          <Button
            variant="ghost"
            size="block"
            {...menu.getLeafItemProps<HTMLButtonElement>({
              className: menu.classes.item,
            })}
            aria-pressed={htmlArtifactsActive}
            data-active={htmlArtifactsActive ? 'true' : 'false'}
            onClick={() => updateHtmlArtifacts(!htmlArtifactsActive)}
            disabled={disabled}
          >
            <CodeIcon size={14} />
            <ComposerMenuItemBody
              label={t('chat.composerHtmlArtifacts')}
              help={t('chat.composerHtmlArtifactsHint')}
            />
            <Switch
              size="xs"
              checked={htmlArtifactsActive}
              disabled={disabled}
              className={styles.composerMenuSwitch}
              onClick={(event) => event.stopPropagation()}
              onCheckedChange={updateHtmlArtifacts}
            />
          </Button>
        ) : null
      case 'goal':
        return canToggleGoalMode ? (
          <Button
            variant="ghost"
            size="block"
            {...menu.getLeafItemProps<HTMLButtonElement>({
              className: menu.classes.item,
            })}
            aria-pressed={goalModeActive}
            data-active={goalModeActive ? 'true' : 'false'}
            onClick={() => updateGoalMode(!goalModeActive)}
            disabled={disabled}
          >
            <TargetIcon size={14} />
            <ComposerMenuItemBody
              label={t('chat.composerGoalMode')}
              help={t('chat.composerGoalModeHint')}
            />
            <Switch
              size="xs"
              checked={goalModeActive}
              disabled={disabled}
              className={styles.composerMenuSwitch}
              onClick={(event) => event.stopPropagation()}
              onCheckedChange={updateGoalMode}
            />
          </Button>
        ) : null
      case 'orchestrator': {
        const orchestratorDisabled = disabled || !canUseOrchestratorMode
        return canToggleOrchestratorMode ? (
          <Button
            variant="ghost"
            size="block"
            {...menu.getLeafItemProps<HTMLButtonElement>({
              className: menu.classes.item,
            })}
            aria-pressed={orchestratorModeActive}
            data-active={orchestratorModeActive ? 'true' : 'false'}
            onClick={() => updateOrchestratorMode(!orchestratorModeActive)}
            disabled={orchestratorDisabled}
          >
            <FlowArrowIcon size={14} />
            <ComposerMenuItemBody
              label={t('chat.composerOrchestratorMode')}
              help={t('chat.composerOrchestratorModeHint')}
            />
            <Switch
              size="xs"
              checked={orchestratorModeActive}
              disabled={orchestratorDisabled}
              className={styles.composerMenuSwitch}
              onClick={(event) => event.stopPropagation()}
              onCheckedChange={updateOrchestratorMode}
            />
          </Button>
        ) : null
      }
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
