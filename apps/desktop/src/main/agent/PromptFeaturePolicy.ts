import type { RuntimePromptFeaturePolicy } from '@velaros-ai/agent'

import { isWorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  filterDesktopPromptFeaturesForScope,
  getDesktopPromptFeatureLabel,
  getDesktopPromptFeaturesForToolCategories,
  getDesktopRequiredPromptFeatureForTool,
  getDesktopToolCategoriesForPromptFeatures,
  isDesktopOfficePromptFeature,
  normalizeDesktopPromptFeatures,
  shouldDescribeDesktopPromptFeatureAsSelected,
} from '@shared/capabilities/DesktopPromptFeatures'

/**
 * 桌面端提示词特性策略：把 core 常量层的 feature/category 映射
 * 适配成 Agent 编码会话追踪器需要的 RuntimePromptFeaturePolicy 形状。
 */
const DesktopPromptFeaturePolicy: RuntimePromptFeaturePolicy = {
  normalize: normalizeDesktopPromptFeatures,
  normalizeForScope: (features, scope) =>
    isWorkspaceSpaceKind(scope)
      ? filterDesktopPromptFeaturesForScope(features, scope)
      : normalizeDesktopPromptFeatures(features),
  getLabel: getDesktopPromptFeatureLabel,
  shouldDescribeAsSelected: shouldDescribeDesktopPromptFeatureAsSelected,
  getCategoriesForFeatures: getDesktopToolCategoriesForPromptFeatures,
  getFeaturesForCategories: getDesktopPromptFeaturesForToolCategories,
  getRequiredFeatureForTool: (toolName, categoryId) =>
    getDesktopRequiredPromptFeatureForTool(toolName, categoryId),
  isOfficeFeature: isDesktopOfficePromptFeature,
}

export { DesktopPromptFeaturePolicy }
