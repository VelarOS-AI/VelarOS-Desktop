import type { RuntimePromptFeaturePolicy } from '@velaros-ai/agent-runtime'
import {
  getPromptFeatureLabel,
  getPromptFeaturesForToolCategories,
  getRequiredPromptFeatureForTool,
  getToolCategoriesForPromptFeatures,
  isOfficePromptFeature,
  normalizePromptFeatures,
} from '@velaros-ai/core/constants/promptFeatures'

/**
 * 桌面端提示词特性策略：把 core 常量层的 feature/category 映射
 * 适配成 agent-runtime 编码会话追踪器需要的 RuntimePromptFeaturePolicy 形状。
 */
const DesktopPromptFeaturePolicy: RuntimePromptFeaturePolicy = {
  normalize: normalizePromptFeatures,
  getLabel: getPromptFeatureLabel,
  getCategoriesForFeatures: getToolCategoriesForPromptFeatures,
  getFeaturesForCategories: getPromptFeaturesForToolCategories,
  getRequiredFeatureForTool: (toolName, categoryId) =>
    categoryId ? getRequiredPromptFeatureForTool(toolName, categoryId) : null,
  isOfficeFeature: isOfficePromptFeature,
}

export { DesktopPromptFeaturePolicy }
