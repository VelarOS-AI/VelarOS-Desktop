import type { RuntimePromptFeaturePolicy } from '@velaros/agent-runtime'

import {
  getPromptFeatureLabel,
  getPromptFeaturesForToolCategories,
  getRequiredPromptFeatureForTool,
  getToolCategoriesForPromptFeatures,
  isOfficePromptFeature,
  normalizePromptFeatures,
} from '@velaros/core/constants/promptFeatures'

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
