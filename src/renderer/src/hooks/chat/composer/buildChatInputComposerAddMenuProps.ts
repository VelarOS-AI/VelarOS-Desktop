import {
  type ChatInputManualTestPromptOption,
  type ChatInputSkillOption,
} from '@components/chat/composer/chatInputTypes'
import { type ComposerAddMenuProps } from '@components/chat/composer/ComposerAddMenu'
import type { MessageKey } from '@/i18n'

export interface ChatInputComposerAddMenuBridgeInput {
  disabled: boolean
  t: (key: MessageKey, params?: Record<string, string | number>) => string
  menuOpen: boolean
  onMenuOpenChange: (open: boolean) => void
  activeSubmenuId: ComposerAddMenuProps['menu']['activeSubmenuId']
  onActiveSubmenuChangeFromCascading: ComposerAddMenuProps['menu']['onActiveSubmenuChangeFromCascading']
  onCloseSubmenus: ComposerAddMenuProps['menu']['onCloseSubmenus']
  onSelectFilesClick: () => void
  canAttachFiles: boolean
  canToggleSkills: boolean
  quickPrompts: ChatInputManualTestPromptOption[]
  availableSkills: ChatInputSkillOption[]
  selectedSkillIdSet: ReadonlySet<string>
  updateSelectedSkill: ComposerAddMenuProps['features']['updateSelectedSkill']
  handleSelectQuickPrompt: ComposerAddMenuProps['features']['handleSelectQuickPrompt']
}

export function buildChatInputComposerAddMenuProps(
  canShowComposerMenu: boolean,
  input: ChatInputComposerAddMenuBridgeInput
): Nullable<ComposerAddMenuProps> {
  if (!canShowComposerMenu) return null

  return {
    chrome: {
      disabled: input.disabled,
      t: input.t,
      anchorMenuLabel: input.t('chat.composerAddMenu'),
    },
    menu: {
      menuOpen: input.menuOpen,
      onMenuOpenChange: input.onMenuOpenChange,
      activeSubmenuId: input.activeSubmenuId,
      onActiveSubmenuChangeFromCascading: input.onActiveSubmenuChangeFromCascading,
      onCloseSubmenus: input.onCloseSubmenus,
    },
    attachments: {
      showAddFilesItem: input.canAttachFiles,
      onSelectFilesClick: input.onSelectFilesClick,
    },
    features: {
      showSkillsSubmenu: input.canToggleSkills,
      showQuickPromptsSubmenu: !input.quickPrompts.isEmpty,
      availableSkills: input.availableSkills,
      quickPrompts: input.quickPrompts,
      selectedSkillIdSet: input.selectedSkillIdSet,
      updateSelectedSkill: input.updateSelectedSkill,
      handleSelectQuickPrompt: input.handleSelectQuickPrompt,
    },
  }
}
