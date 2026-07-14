import { type ComposerAddMenuProps } from '@components/chat/composer/ComposerAddMenu'
import type { MessageKey } from '@/i18n'

export interface ChatInputComposerAddMenuBridgeInput {
  chrome: {
    disabled: boolean
    t: (key: MessageKey, params?: Record<string, string | number>) => string
  }
  menu: ComposerAddMenuProps['menu']
  attachments: {
    onSelectFilesClick: () => void
    canAttachFiles: boolean
  }
  features: Omit<
    ComposerAddMenuProps['features'],
    'showSkillsSubmenu' | 'showQuickPromptsSubmenu' | 'showPluginsSubmenu'
  > & {
    canTogglePlugins: boolean
    canToggleSkills: boolean
  }
}

export function buildChatInputComposerAddMenuProps(
  canShowComposerMenu: boolean,
  input: ChatInputComposerAddMenuBridgeInput
): Nullable<ComposerAddMenuProps> {
  if (!canShowComposerMenu) return null
  const { chrome, menu, attachments, features } = input
  const { canTogglePlugins, canToggleSkills, pluginOptions, quickPrompts, ...featureControls } =
    features

  return {
    chrome: {
      ...chrome,
      anchorMenuLabel: chrome.t('chat.composerAddMenu'),
    },
    menu,
    attachments: {
      showAddFilesItem: attachments.canAttachFiles,
      onSelectFilesClick: attachments.onSelectFilesClick,
    },
    features: {
      ...featureControls,
      showSkillsSubmenu: canToggleSkills,
      showQuickPromptsSubmenu: !quickPrompts.isEmpty,
      showPluginsSubmenu: canTogglePlugins && !pluginOptions.isEmpty,
      quickPrompts,
      pluginOptions,
    },
  }
}
