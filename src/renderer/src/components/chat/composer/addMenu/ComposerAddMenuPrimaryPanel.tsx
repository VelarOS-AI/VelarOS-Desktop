import { type ComponentType, Fragment, type ReactElement, type ReactNode } from 'react'
import {
  ChatsCircleIcon,
  FileCodeIcon,
  PaperclipIcon,
} from '@phosphor-icons/react'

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
