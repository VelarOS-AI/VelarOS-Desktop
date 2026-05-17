import type { CascadingMenuSubmenuLayout } from '@velaros/ui-foundation'

import type { ChatPromptFeatureId } from '@shared/types'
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
  submenuLayout?: CascadingMenuSubmenuLayout
  composerOfficeDetailOpen: boolean
  setComposerOfficeDetailOpen: (open: boolean) => void
  onSelectFilesClick: () => void
  hasOrchestratorControl: boolean
  canUseOrchestrator: boolean
  canAttachFiles: boolean
  canTogglePromptFeatures: boolean
  canToggleSkills: boolean
  manualTestPrompts: ChatInputManualTestPromptOption[]
  isOrchestratorModeActive: boolean
  selectedPromptFeatures: ReadonlySet<ChatPromptFeatureId>
  hasOfficeFeatureSelected: boolean
  availableSkills: ChatInputSkillOption[]
  selectedSkillIdSet: ReadonlySet<string>
  updateOrchestratorMode: ComposerAddMenuProps['orchestrator']['updateOrchestratorMode']
  updatePromptFeature: ComposerAddMenuProps['features']['updatePromptFeature']
  updatePromptFeatureGroup: ComposerAddMenuProps['features']['updatePromptFeatureGroup']
  updateSelectedSkill: ComposerAddMenuProps['features']['updateSelectedSkill']
  handleTogglePluginFeature: ComposerAddMenuProps['features']['handleTogglePluginFeature']
  handleSelectManualTestPrompt: ComposerAddMenuProps['features']['handleSelectManualTestPrompt']
}

export function buildChatInputComposerAddMenuProps(
  canShowComposerMenu: boolean,
  input: ChatInputComposerAddMenuBridgeInput
): Nullable<ComposerAddMenuProps> {
  if (!canShowComposerMenu) {
    return null
  }

    const objectAssemblySource50 = input
  const { disabled, t, menuOpen, onMenuOpenChange, activeSubmenuId, onActiveSubmenuChangeFromCascading, onCloseSubmenus, submenuLayout = 'flyout', composerOfficeDetailOpen, setComposerOfficeDetailOpen } = objectAssemblySource50
  const { onSelectFilesClick, hasOrchestratorControl, canUseOrchestrator, canAttachFiles, canTogglePromptFeatures, canToggleSkills, manualTestPrompts, isOrchestratorModeActive, selectedPromptFeatures, hasOfficeFeatureSelected } = objectAssemblySource50
  const { availableSkills, selectedSkillIdSet, updateOrchestratorMode, updatePromptFeature, updatePromptFeatureGroup, updateSelectedSkill, handleTogglePluginFeature, handleSelectManualTestPrompt } = objectAssemblySource50

  return {
    chrome: {
      disabled,
      t,
      anchorMenuLabel: t('chat.composerAddMenu'),
    },
    menu: {
      menuOpen,
      onMenuOpenChange,
      activeSubmenuId,
      onActiveSubmenuChangeFromCascading,
      onCloseSubmenus,
      submenuLayout,
    },
    attachments: {
      showAddFilesItem: canAttachFiles,
      onSelectFilesClick,
    },
    orchestrator: {
      showOrchestratorToggle: hasOrchestratorControl,
      canUseOrchestrator,
      isOrchestratorModeActive,
      updateOrchestratorMode,
    },
    features: {
      showPromptFeatureToggles: canTogglePromptFeatures,
      showPluginsSubmenu: canTogglePromptFeatures,
      showSkillsSubmenu: canToggleSkills,
      showTestsSubmenu: manualTestPrompts.length > 0,
      composerOfficeDetailOpen,
      setComposerOfficeDetailOpen,
      selectedPromptFeatures,
      hasOfficeFeatureSelected,
      availableSkills,
      manualTestPrompts,
      selectedSkillIdSet,
      updatePromptFeature,
      updatePromptFeatureGroup,
      updateSelectedSkill,
      handleTogglePluginFeature,
      handleSelectManualTestPrompt,
    },
  }
}
