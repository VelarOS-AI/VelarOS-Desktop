import type { RuntimePromptFeaturePolicy } from '@velaros-ai/agent-runtime'

import {
  getDesktopPromptFeatureLabel,
  getDesktopPromptFeaturesForToolCategories,
  getDesktopRequiredPromptFeatureForTool,
  getDesktopToolCategoriesForPromptFeatures,
  isDesktopOfficePromptFeature,
  normalizeDesktopPromptFeatures,
} from '@shared/capabilities/DesktopPromptFeatures'

/**
 * 桌面端提示词特性策略：把 core 常量层的 feature/category 映射
 * 适配成 agent-runtime 编码会话追踪器需要的 RuntimePromptFeaturePolicy 形状。
 */
const DesktopPromptFeaturePolicy: RuntimePromptFeaturePolicy = {
  normalize: normalizeDesktopPromptFeatures,
  getLabel: getDesktopPromptFeatureLabel,
  getCategoriesForFeatures: getDesktopToolCategoriesForPromptFeatures,
  getFeaturesForCategories: getDesktopPromptFeaturesForToolCategories,
  getRequiredFeatureForTool: (toolName, categoryId) =>
    getDesktopRequiredPromptFeatureForTool(toolName, categoryId),
  isOfficeFeature: isDesktopOfficePromptFeature,
}

export { DesktopPromptFeaturePolicy }
