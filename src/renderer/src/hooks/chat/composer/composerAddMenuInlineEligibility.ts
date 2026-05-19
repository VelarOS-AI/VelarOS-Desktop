import {
  ChatPromptFeatureOptions,
  OfficePromptFeatureOptions,
} from '@components/chat/composer/chatInputUtils'

/** 主面板可见项数最大值（含）时仍可按「轻量内容」使用堆叠子菜单 */
export const CascadingMenuInlineMaxPrimaryItems = 3

/** 每个飞层 / 子面板内选项数最大值（含） */
export const CascadingMenuInlineMaxSubmenuItems = 3

export interface ComposerAddMenuSubmenuInlineEligibilityInput {
  onFilesChange?: unknown
  onPromptFeaturesChange?: unknown
  onAgentExperienceModeChange?: unknown
  onOrchestratorModeChange?: unknown
  onPermissionApprovalModeChange?: unknown
  onSelectedSkillIdsChange?: unknown
  availableSkills: readonly unknown[]
  manualTestPrompts: readonly unknown[]
  thinkingDepthOptions: readonly unknown[]
}

/**
 * 与 `ComposerAddMenu` 一致：主面板行数不超过 {@link CascadingMenuInlineMaxPrimaryItems}，
 * 且每一列有子菜单时，右侧列表项数均不超过 {@link CascadingMenuInlineMaxSubmenuItems}。
 */
export function isComposerAddMenuEligibleForSubmenuInline(
  input: ComposerAddMenuSubmenuInlineEligibilityInput
): boolean {
  const {
    onFilesChange,
    onPromptFeaturesChange,
    onAgentExperienceModeChange,
    onOrchestratorModeChange,
    onPermissionApprovalModeChange,
    onSelectedSkillIdsChange,
    availableSkills,
    manualTestPrompts,
    thinkingDepthOptions,
  } = input

  let primary = 0
  if (onFilesChange) {
    primary += 1
  }
  if (onPromptFeaturesChange) {
    primary += 1
  }
  if (onAgentExperienceModeChange) {
    primary += 1
  }
  if (onOrchestratorModeChange) {
    primary += 1
  }
  if (onAgentExperienceModeChange) {
    primary += 1
  }
  if (onPermissionApprovalModeChange) {
    primary += 1
  }
  if (onPromptFeaturesChange) {
    primary += 1
  }
  if (onSelectedSkillIdsChange && availableSkills.length > 0) {
    primary += 1
  }
  if (manualTestPrompts.length > 0) {
    primary += 1
  }

  if (primary === 0 || primary > CascadingMenuInlineMaxPrimaryItems) {
    return false
  }

  if (
    onAgentExperienceModeChange &&
    thinkingDepthOptions.length > CascadingMenuInlineMaxSubmenuItems
  ) {
    return false
  }

  if (onSelectedSkillIdsChange && availableSkills.length > 0) {
    if (availableSkills.length > CascadingMenuInlineMaxSubmenuItems) {
      return false
    }
  }

  if (manualTestPrompts.length > 0) {
    if (manualTestPrompts.length > CascadingMenuInlineMaxSubmenuItems) {
      return false
    }
  }

  if (onPromptFeaturesChange) {
    if (ChatPromptFeatureOptions.length > CascadingMenuInlineMaxSubmenuItems) {
      return false
    }
    if (OfficePromptFeatureOptions.length > CascadingMenuInlineMaxSubmenuItems) {
      return false
    }
  }

  return true
}

/** 厂商与各家模型列表均不超过 {@link CascadingMenuInlineMaxSubmenuItems}（主列厂商数不超过 {@link CascadingMenuInlineMaxPrimaryItems}） */
export function isModelSelectionMenuEligibleForSubmenuInline(
  providers: ReadonlyArray<{ models: readonly unknown[] }>
): boolean {
  if (providers.length === 0 || providers.length > CascadingMenuInlineMaxPrimaryItems) {
    return false
  }

  return providers.every((p) => p.models.length <= CascadingMenuInlineMaxSubmenuItems)
}
