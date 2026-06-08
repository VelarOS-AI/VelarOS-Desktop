import type {
  BrowserControlMode,
  ChatPromptFeatureId,
  RunProfileSelectionId,
  SessionPermissionApprovalMode,
} from '@velaros/core/types'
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

export interface ComposerAddMenuOrchestratorProps {
  showOrchestratorToggle: boolean
  canUseExperimentalFeatures: boolean
  canUseOrchestrator: boolean
  isOrchestratorModeActive: boolean
  updateOrchestratorMode: (enabled: boolean) => void
}

export interface ComposerAddMenuExecutionProps {
  showAutoMemoryControl: boolean
  showGoalModeControl: boolean
  showWebSearchControl: boolean
  showWorkspaceSandboxControl: boolean
  showPermissionControl: boolean
  autoMemoryEnabled: boolean
  goalMode: boolean
  webSearchEnabled: boolean
  workspaceSandboxEnabled: boolean
  permissionApprovalMode: SessionPermissionApprovalMode
  updatePermissionApprovalMode: (mode: SessionPermissionApprovalMode) => void
  updateAutoMemoryEnabled: (enabled: boolean) => void
  updateGoalMode: (enabled: boolean) => void
  updateWebSearchEnabled: (enabled: boolean) => void
  updateWorkspaceSandboxEnabled: (enabled: boolean) => void
}

export interface ComposerAddMenuRunProfileProps {
  showRunProfileControl: boolean
  runProfile: RunProfileSelectionId
  updateRunProfile: (profile: RunProfileSelectionId) => void
}

export interface ComposerAddMenuFeaturesProps {
  showPromptFeatureToggles: boolean
  showPluginsSubmenu: boolean
  showSkillsSubmenu: boolean
  showTestsSubmenu: boolean
  showQuickPromptsSubmenu: boolean
  composerOfficeDetailOpen: boolean
  setComposerOfficeDetailOpen: (open: boolean) => void
  selectedPromptFeatures: ReadonlySet<ChatPromptFeatureId>
  hasOfficeFeatureSelected: boolean
  availableSkills: ChatInputSkillOption[]
  manualTestPrompts: ChatInputManualTestPromptOption[]
  quickPrompts: ChatInputManualTestPromptOption[]
  browserControlMode: BrowserControlMode
  selectedSkillIdSet: ReadonlySet<string>
  updatePromptFeature: (feature: ChatPromptFeatureId, enabled: boolean) => void
  updateBrowserControlMode: (mode: BrowserControlMode) => void
  updatePromptFeatureGroup: (option: ChatInputPromptFeatureGroupOption, enabled: boolean) => void
  updateSelectedSkill: (skillId: string, enabled: boolean) => void
  handleTogglePluginFeature: (feature: ChatPromptFeatureId) => void
  handleSelectManualTestPrompt: (option: ChatInputManualTestPromptOption) => void
  handleSelectQuickPrompt: (option: ChatInputManualTestPromptOption) => void
}

export interface ComposerAddMenuProps {
  chrome: ComposerAddMenuChromeProps
  menu: ComposerAddMenuMenuProps
  attachments: ComposerAddMenuAttachmentsProps
  execution: ComposerAddMenuExecutionProps
  runProfile: ComposerAddMenuRunProfileProps
  orchestrator: ComposerAddMenuOrchestratorProps
  features: ComposerAddMenuFeaturesProps
}
