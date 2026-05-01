import type { ChatPromptFeatureId, ToolCategoryId } from '@shared/types'

const OfficePromptFeatures: ChatPromptFeatureId[] = [
  'office-document',
  'office-spreadsheet',
  'office-presentation',
]

const PluginPromptFeatures: ChatPromptFeatureId[] = [
  ...OfficePromptFeatures,
  'browser',
  'widget',
]

const PromptFeatureLabels: Record<ChatPromptFeatureId, string> = {
  plan: 'Plan',
  'office-document': 'Documents',
  'office-spreadsheet': 'Spreadsheets',
  'office-presentation': 'Presentations',
  browser: 'Browser Use',
  widget: 'Widget',
}

const ToolPromptFeatureRequirements: Partial<Record<string, ChatPromptFeatureId>> = {
  create_word_document: 'office-document',
  create_spreadsheet: 'office-spreadsheet',
  create_presentation: 'office-presentation',
  visualize_read_me: 'widget',
  show_widget: 'widget',
}

function normalizePromptFeatures(features: readonly ChatPromptFeatureId[] = []): ChatPromptFeatureId[] {
  return [...new Set(features)].filter((feature) => PluginPromptFeatures.includes(feature))
}

function getToolCategoriesForPromptFeatures(
  features: readonly ChatPromptFeatureId[] = []
): ToolCategoryId[] {
  const categories = new Set<ToolCategoryId>()

  normalizePromptFeatures(features).forEach((feature) => {
    switch (feature) {
      case 'office-document':
      case 'office-spreadsheet':
      case 'office-presentation':
        categories.add('office')
        break
      case 'browser':
        categories.add('browser')
        break
      case 'widget':
        categories.add('general')
        break
      case 'plan':
        break
    }
  })

  return [...categories]
}

function getPromptFeaturesForToolCategories(
  categories: readonly ToolCategoryId[] = []
): ChatPromptFeatureId[] {
  const features = new Set<ChatPromptFeatureId>()

  categories.forEach((categoryId) => {
    switch (categoryId) {
      case 'office':
        OfficePromptFeatures.forEach((feature) => features.add(feature))
        break
      case 'browser':
        features.add('browser')
        break
      default:
        break
    }
  })

  return [...features]
}

function getRequiredPromptFeatureForTool(
  toolName: string,
  categoryId: ToolCategoryId
): ChatPromptFeatureId | null {
  if (categoryId === 'browser') {
    return 'browser'
  }

  return ToolPromptFeatureRequirements[toolName] ?? null
}

function getPromptFeatureLabel(feature: ChatPromptFeatureId): string {
  return PromptFeatureLabels[feature] ?? feature
}

export {
  getPromptFeatureLabel,
  getPromptFeaturesForToolCategories,
  getRequiredPromptFeatureForTool,
  getToolCategoriesForPromptFeatures,
  normalizePromptFeatures,
  PluginPromptFeatures,
}
