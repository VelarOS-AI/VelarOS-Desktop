import type {
  BrowserControlMode,
  ChatPromptFeatureId,
  RunProfileSelectionId,
  SessionPermissionApprovalMode,
} from '@velaros/core/types'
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
  composerOfficeDetailOpen: boolean
  setComposerOfficeDetailOpen: (open: boolean) => void
  onSelectFilesClick: () => void
  hasOrchestratorControl: boolean
  hasAutoMemoryControl: boolean
  hasGoalModeControl: boolean
  hasWebSearchControl: boolean
  hasWorkspaceSandboxControl: boolean
  hasPermissionControl: boolean
  autoMemoryEnabled: boolean
  goalMode: boolean
  webSearchEnabled: boolean
  workspaceSandboxEnabled: boolean
  permissionApprovalMode: SessionPermissionApprovalMode
  canChooseRunProfile: boolean
  runProfile: RunProfileSelectionId
  canUseExperimentalFeatures: boolean
  canUseOrchestrator: boolean
  canAttachFiles: boolean
  canTogglePromptFeatures: boolean
  canToggleSkills: boolean
  manualTestPrompts: ChatInputManualTestPromptOption[]
  quickPrompts: ChatInputManualTestPromptOption[]
  browserControlMode: BrowserControlMode
  isOrchestratorModeActive: boolean
  selectedPromptFeatures: ReadonlySet<ChatPromptFeatureId>
  hasOfficeFeatureSelected: boolean
  availableSkills: ChatInputSkillOption[]
  selectedSkillIdSet: ReadonlySet<string>
  updateOrchestratorMode: ComposerAddMenuProps['orchestrator']['updateOrchestratorMode']
  updatePermissionApprovalMode: ComposerAddMenuProps['execution']['updatePermissionApprovalMode']
  updateRunProfile: ComposerAddMenuProps['runProfile']['updateRunProfile']
  updateAutoMemoryEnabled: ComposerAddMenuProps['execution']['updateAutoMemoryEnabled']
  updateGoalMode: ComposerAddMenuProps['execution']['updateGoalMode']
  updateWebSearchEnabled: ComposerAddMenuProps['execution']['updateWebSearchEnabled']
  updateWorkspaceSandboxEnabled: ComposerAddMenuProps['execution']['updateWorkspaceSandboxEnabled']
  updateBrowserControlMode: ComposerAddMenuProps['features']['updateBrowserControlMode']
  updatePromptFeature: ComposerAddMenuProps['features']['updatePromptFeature']
  updatePromptFeatureGroup: ComposerAddMenuProps['features']['updatePromptFeatureGroup']
  updateSelectedSkill: ComposerAddMenuProps['features']['updateSelectedSkill']
  handleTogglePluginFeature: ComposerAddMenuProps['features']['handleTogglePluginFeature']
  handleSelectManualTestPrompt: ComposerAddMenuProps['features']['handleSelectManualTestPrompt']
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
    execution: {
      ...input,
      showAutoMemoryControl: input.hasAutoMemoryControl,
      showGoalModeControl: input.hasGoalModeControl,
      showWebSearchControl: input.hasWebSearchControl,
      showWorkspaceSandboxControl: input.hasWorkspaceSandboxControl,
      showPermissionControl: input.hasPermissionControl,
    },
    runProfile: {
      showRunProfileControl: input.canChooseRunProfile,
      runProfile: input.runProfile,
      updateRunProfile: input.updateRunProfile,
    },
    orchestrator: {
      showOrchestratorToggle: input.hasOrchestratorControl,
      canUseExperimentalFeatures: input.canUseExperimentalFeatures,
      canUseOrchestrator: input.canUseOrchestrator,
      isOrchestratorModeActive: input.isOrchestratorModeActive,
      updateOrchestratorMode: input.updateOrchestratorMode,
    },
    features: {
      ...input,
      showPromptFeatureToggles: input.canTogglePromptFeatures,
      showPluginsSubmenu: input.canTogglePromptFeatures,
      showSkillsSubmenu: input.canToggleSkills,
      showTestsSubmenu: !input.manualTestPrompts.isEmpty,
      showQuickPromptsSubmenu: !input.quickPrompts.isEmpty,
    },
  }
}
