import type { MessageKey } from '@/i18n'

import type {
  ChatInputManualTestPromptOption,
  ChatInputSkillOption,
  ComposerSubmenuId,
} from '../chatInputTypes'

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

export interface ComposerAddMenuFeaturesProps {
  showSkillsSubmenu: boolean
  showQuickPromptsSubmenu: boolean
  availableSkills: ChatInputSkillOption[]
  quickPrompts: ChatInputManualTestPromptOption[]
  selectedSkillIdSet: ReadonlySet<string>
  updateSelectedSkill: (skillId: string, enabled: boolean) => void
  handleSelectQuickPrompt: (option: ChatInputManualTestPromptOption) => void
}

export interface ComposerAddMenuProps {
  chrome: ComposerAddMenuChromeProps
  menu: ComposerAddMenuMenuProps
  attachments: ComposerAddMenuAttachmentsProps
  features: ComposerAddMenuFeaturesProps
}
