import type { ChatPromptFeatureId } from '@velaros/core/types'

import type { MessageKey } from '@/i18n'

import type {
  ChatInputManualTestPromptOption,
  ChatInputPromptFeatureGroupOption,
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
  showPluginsSubmenu: boolean
  canTogglePlanFeature: boolean
  planModeActive: boolean
  updatePlanMode: (enabled: boolean) => void
  canToggleProposalFeature: boolean
  proposalModeActive: boolean
  updateProposalMode: (enabled: boolean) => void
  canToggleHtmlArtifacts: boolean
  htmlArtifactsActive: boolean
  updateHtmlArtifacts: (enabled: boolean) => void
  canToggleWorkbenchEditorControl?: boolean
  workbenchEditorControlActive?: boolean
  updateWorkbenchEditorControl?: (enabled: boolean) => void
  canToggleGoalMode: boolean
  goalModeActive: boolean
  updateGoalMode: (enabled: boolean) => void
  availableSkills: ChatInputSkillOption[]
  quickPrompts: ChatInputManualTestPromptOption[]
  pluginOptions: ChatInputPromptFeatureGroupOption[]
  selectedPromptFeatures: ReadonlySet<ChatPromptFeatureId>
  updatePromptFeatureGroup: (option: ChatInputPromptFeatureGroupOption, enabled: boolean) => void
  selectedSkillIdSet: ReadonlySet<string>
  updateSelectedSkill: (skillId: string, enabled: boolean) => void
  handleSelectQuickPrompt: (option: ChatInputManualTestPromptOption) => void
}

export interface ComposerAddMenuProps {
  chrome: ComposerAddMenuChromeProps
  menu: ComposerAddMenuMenuProps
  attachments: ComposerAddMenuAttachmentsProps
  features: ComposerAddMenuFeaturesProps
  density?: 'default' | 'compact'
}
