import type {
  AgentExperienceMode,
  BrowserControlMode,
  ChatPromptFeatureId,
  RunProfileSelectionId,
  SessionPermissionApprovalMode,
  ThinkingDepth,
  ToolSurfaceProfileId,
} from '@shared/types'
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
  hasExecutionModeControl: boolean
  hasThinkingDepthControl: boolean
  hasAutoMemoryControl: boolean
  hasPermissionControl: boolean
  agentExperienceMode: AgentExperienceMode
  teamModeAvailable: boolean
  teamModeUnavailableReason?: string
  thinkingDepth: ThinkingDepth
  thinkingDepthOptions: Array<{ value: ThinkingDepth; label: string }>
  autoMemoryEnabled: boolean
  permissionApprovalMode: SessionPermissionApprovalMode
  canChooseToolSurface: boolean
  toolSurfaceProfile: ToolSurfaceProfileId
  canChooseRunProfile: boolean
  runProfile: RunProfileSelectionId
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
  updateAgentExperienceMode: ComposerAddMenuProps['execution']['updateAgentExperienceMode']
  updatePermissionApprovalMode: ComposerAddMenuProps['execution']['updatePermissionApprovalMode']
  updateToolSurfaceProfile: ComposerAddMenuProps['toolSurface']['updateToolSurfaceProfile']
  updateRunProfile: ComposerAddMenuProps['runProfile']['updateRunProfile']
  updateThinkingDepth: ComposerAddMenuProps['execution']['updateThinkingDepth']
  updateAutoMemoryEnabled: ComposerAddMenuProps['execution']['updateAutoMemoryEnabled']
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
  if (!canShowComposerMenu) {
    return null
  }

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
      showExecutionModeControl: input.hasExecutionModeControl,
      showThinkingDepthControl: input.hasThinkingDepthControl,
      showAutoMemoryControl: input.hasAutoMemoryControl,
      showPermissionControl: input.hasPermissionControl,
    },
    toolSurface: {
      showToolSurfaceControl: input.canChooseToolSurface,
      toolSurfaceProfile: input.toolSurfaceProfile,
      updateToolSurfaceProfile: input.updateToolSurfaceProfile,
    },
    runProfile: {
      showRunProfileControl: input.canChooseRunProfile,
      runProfile: input.runProfile,
      updateRunProfile: input.updateRunProfile,
    },
    orchestrator: {
      showOrchestratorToggle: input.hasOrchestratorControl,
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
