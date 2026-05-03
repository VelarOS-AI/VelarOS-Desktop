import type { ChatPromptFeatureId, ToolCategoryId } from '@shared/types'

const OfficePromptFeatures: ChatPromptFeatureId[] = [
  'office-document',
  'office-spreadsheet',
  'office-presentation',
  'office-pdf-convert',
  'office-pdf-edit',
  'office-latex-pdf',
]
const PluginPromptFeatures: ChatPromptFeatureId[] = [
  'office',
  ...OfficePromptFeatures,
  'browser',
  'widget',
]

const PromptFeatureLabels: Record<ChatPromptFeatureId, string> = {
  plan: 'Plan',
  office: 'Office',
  'office-document': 'Word',
  'office-spreadsheet': 'Excel',
  'office-presentation': 'PowerPoint',
  'office-pdf-convert': 'PDF Convert',
  'office-pdf-edit': 'PDF Edit',
  'office-latex-pdf': 'LaTeX PDF',
  browser: 'Browser Use',
  widget: 'Widget',
}

const ToolPromptFeatureRequirements: Partial<Record<string, ChatPromptFeatureId>> = {
  create_word_document: 'office-document',
  create_spreadsheet: 'office-spreadsheet',
  create_presentation: 'office-presentation',
  convert_word_to_pdf: 'office-pdf-convert',
  convert_pdf_to_word: 'office-pdf-convert',
  create_latex_pdf: 'office-latex-pdf',
  edit_pdf_document: 'office-pdf-edit',
  visualize_read_me: 'widget',
  show_widget: 'widget',
}

function isOfficePromptFeature(feature: ChatPromptFeatureId): boolean {
  return feature === 'office' || OfficePromptFeatures.includes(feature)
}

function normalizePromptFeatures(
  features: readonly ChatPromptFeatureId[] = []
): ChatPromptFeatureId[] {
  return [...new Set(features)].filter((feature) => PluginPromptFeatures.includes(feature))
}

function getToolCategoriesForPromptFeatures(
  features: readonly ChatPromptFeatureId[] = []
): ToolCategoryId[] {
  const categories = new Set<ToolCategoryId>()

  normalizePromptFeatures(features).forEach((feature) => {
    switch (feature) {
      case 'office':
      case 'office-document':
      case 'office-spreadsheet':
      case 'office-presentation':
      case 'office-pdf-convert':
      case 'office-pdf-edit':
      case 'office-latex-pdf':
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
        features.add('office')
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
  isOfficePromptFeature,
  normalizePromptFeatures,
  OfficePromptFeatures,
  PluginPromptFeatures,
}
