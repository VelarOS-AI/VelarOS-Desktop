import type { ChatPromptFeatureId, ToolCategoryId } from '@velaros/core/types'

export type PromptFeatureIconId =
  | 'office'
  | 'browser'
  | 'widget'
  | 'word'
  | 'spreadsheet'
  | 'presentation'
  | 'pdf'
  | 'latex'

export interface PromptFeatureManifest {
  id: ChatPromptFeatureId
  label: string
  labelKey: string
  iconId: PromptFeatureIconId
  toolCategoryIds: readonly ToolCategoryId[]
  requiredToolNames?: readonly string[]
  parentId?: ChatPromptFeatureId
  pluginFeature?: boolean
  categoryDefault?: boolean
}

export interface PromptFeatureGroupManifest {
  id: string
  featureIds: readonly ChatPromptFeatureId[]
  labelKey: string
  iconId: PromptFeatureIconId
  parentId?: ChatPromptFeatureId
}

const PromptFeatureManifestDefinitions = [
  {
    id: 'plan',
    label: 'Plan',
    labelKey: 'chat.composerPlanMode',
    iconId: 'widget',
    toolCategoryIds: [],
  },
  {
    id: 'office',
    label: 'Office',
    labelKey: 'chat.composerPluginOffice',
    iconId: 'office',
    toolCategoryIds: ['office'],
    pluginFeature: true,
    categoryDefault: true,
  },
  {
    id: 'office-document',
    label: 'Word',
    labelKey: 'chat.composerPluginDocuments',
    iconId: 'word',
    toolCategoryIds: ['office'],
    requiredToolNames: ['create_word_document'],
    parentId: 'office',
    pluginFeature: true,
  },
  {
    id: 'office-spreadsheet',
    label: 'Excel',
    labelKey: 'chat.composerPluginSpreadsheets',
    iconId: 'spreadsheet',
    toolCategoryIds: ['office'],
    requiredToolNames: ['create_spreadsheet'],
    parentId: 'office',
    pluginFeature: true,
  },
  {
    id: 'office-presentation',
    label: 'PowerPoint',
    labelKey: 'chat.composerPluginPresentations',
    iconId: 'presentation',
    toolCategoryIds: ['office'],
    requiredToolNames: ['create_presentation'],
    parentId: 'office',
    pluginFeature: true,
  },
  {
    id: 'office-pdf-convert',
    label: 'PDF Convert',
    labelKey: 'chat.composerPluginPdfConvert',
    iconId: 'pdf',
    toolCategoryIds: ['office'],
    requiredToolNames: ['convert_word_to_pdf', 'convert_pdf_to_word'],
    parentId: 'office',
    pluginFeature: true,
  },
  {
    id: 'office-pdf-edit',
    label: 'PDF Edit',
    labelKey: 'chat.composerPluginPdfEdit',
    iconId: 'pdf',
    toolCategoryIds: ['office'],
    requiredToolNames: ['edit_pdf_document'],
    parentId: 'office',
    pluginFeature: true,
  },
  {
    id: 'office-latex-pdf',
    label: 'LaTeX PDF',
    labelKey: 'chat.composerPluginLatexPdf',
    iconId: 'latex',
    toolCategoryIds: ['office'],
    requiredToolNames: ['create_latex_pdf'],
    parentId: 'office',
    pluginFeature: true,
  },
  {
    id: 'browser',
    label: 'Browser Use',
    labelKey: 'chat.composerPluginBrowser',
    iconId: 'browser',
    toolCategoryIds: ['browser'],
    pluginFeature: true,
    categoryDefault: true,
  },
  {
    id: 'widget',
    label: 'Widget',
    labelKey: 'chat.composerPluginWidget',
    iconId: 'widget',
    toolCategoryIds: ['general'],
    requiredToolNames: ['visualize_read_me', 'show_widget'],
    pluginFeature: true,
  },
] as const satisfies readonly PromptFeatureManifest[]

const PromptFeatureGroupManifestDefinitions = [
  {
    id: 'office-document',
    featureIds: ['office-document'],
    labelKey: 'chat.composerPluginDocuments',
    iconId: 'word',
    parentId: 'office',
  },
  {
    id: 'office-spreadsheet',
    featureIds: ['office-spreadsheet'],
    labelKey: 'chat.composerPluginSpreadsheets',
    iconId: 'spreadsheet',
    parentId: 'office',
  },
  {
    id: 'office-presentation',
    featureIds: ['office-presentation'],
    labelKey: 'chat.composerPluginPresentations',
    iconId: 'presentation',
    parentId: 'office',
  },
  {
    id: 'office-pdf',
    featureIds: ['office-pdf-convert', 'office-pdf-edit'],
    labelKey: 'chat.composerPluginPdf',
    iconId: 'pdf',
    parentId: 'office',
  },
  {
    id: 'office-pdf-convert',
    featureIds: ['office-pdf-convert'],
    labelKey: 'chat.composerPluginPdfConvert',
    iconId: 'pdf',
    parentId: 'office',
  },
  {
    id: 'office-pdf-edit',
    featureIds: ['office-pdf-edit'],
    labelKey: 'chat.composerPluginPdfEdit',
    iconId: 'pdf',
    parentId: 'office',
  },
  {
    id: 'office-latex-pdf',
    featureIds: ['office-latex-pdf'],
    labelKey: 'chat.composerPluginLatexPdf',
    iconId: 'latex',
    parentId: 'office',
  },
] as const satisfies readonly PromptFeatureGroupManifest[]

type DefinedPromptFeatureId = (typeof PromptFeatureManifestDefinitions)[number]['id']
type DefinedPromptFeatureLabelKey = (typeof PromptFeatureManifestDefinitions)[number]['labelKey']
type DefinedPromptFeatureGroupLabelKey =
  (typeof PromptFeatureGroupManifestDefinitions)[number]['labelKey']

export type PromptFeatureLabelKey = DefinedPromptFeatureLabelKey | DefinedPromptFeatureGroupLabelKey

export type PromptFeatureManifestEntry = PromptFeatureManifest & {
  id: DefinedPromptFeatureId
  labelKey: DefinedPromptFeatureLabelKey
}

export type PromptFeatureGroupManifestEntry = PromptFeatureGroupManifest & {
  labelKey: DefinedPromptFeatureGroupLabelKey
}

export const PromptFeatureManifests =
  PromptFeatureManifestDefinitions as readonly PromptFeatureManifestEntry[]
export const PromptFeatureGroupManifests =
  PromptFeatureGroupManifestDefinitions as readonly PromptFeatureGroupManifestEntry[]

function isOfficeChildPromptFeature(feature: PromptFeatureManifest): boolean {
  return feature.parentId === 'office'
}

function isPluginPromptFeatureManifest(feature: PromptFeatureManifest): boolean {
  return feature.pluginFeature === true
}

function isDefaultCategoryPromptFeature(feature: PromptFeatureManifest): boolean {
  return feature.categoryDefault === true
}

export const PromptFeatureOrder = PromptFeatureManifests.map((feature) => feature.id)
export const OfficePromptFeatures = PromptFeatureManifests.filter(isOfficeChildPromptFeature).map(
  (feature) => feature.id
)
export const PluginPromptFeatures = PromptFeatureManifests.filter(
  isPluginPromptFeatureManifest
).map((feature) => feature.id)

const PromptFeatureManifestMap = new Map(
  PromptFeatureManifests.map((feature) => [feature.id, feature])
)
const PromptFeatureToolRequirementMap = new Map<string, ChatPromptFeatureId>()

PromptFeatureManifests.forEach((feature: PromptFeatureManifest) => {
  feature.requiredToolNames?.forEach((toolName) => {
    PromptFeatureToolRequirementMap.set(toolName, feature.id)
  })
})

export function getPromptFeatureManifest(
  featureId: ChatPromptFeatureId
): Nullable<PromptFeatureManifest> {
  return (<T,>(value: T) => (isPresent(value) ? value : null))(PromptFeatureManifestMap.get(featureId))
}

export function isOfficePromptFeature(feature: ChatPromptFeatureId): boolean {
  return feature === 'office' || OfficePromptFeatures.includes(feature)
}

export function normalizePromptFeatures(
  features: readonly ChatPromptFeatureId[] = []
): ChatPromptFeatureId[] {
  const selected = new Set(features)
  return PromptFeatureOrder.filter(
    (feature): feature is ChatPromptFeatureId =>
      selected.has(feature) && PluginPromptFeatures.includes(feature)
  )
}

export function getToolCategoriesForPromptFeatures(
  features: readonly ChatPromptFeatureId[] = []
): ToolCategoryId[] {
  const categories = new Set<ToolCategoryId>()

  normalizePromptFeatures(features).forEach((feature) => {
    getPromptFeatureManifest(feature)?.toolCategoryIds.forEach((category) => {
      categories.add(category)
    })
  })

  return [...categories]
}

export function getPromptFeaturesForToolCategories(
  categories: readonly ToolCategoryId[] = []
): ChatPromptFeatureId[] {
  const categorySet = new Set(categories)
  return PromptFeatureManifests.filter(
    (feature) =>
      isDefaultCategoryPromptFeature(feature) &&
      feature.toolCategoryIds.some((category) => categorySet.has(category))
  ).map((feature) => feature.id)
}

export function getRequiredPromptFeatureForTool(
  toolName: string,
  categoryId: ToolCategoryId
): Nullable<ChatPromptFeatureId> {
  if (categoryId === 'browser') {
    return 'browser'
  }

  return (<T,>(value: T) => (isPresent(value) ? value : null))(PromptFeatureToolRequirementMap.get(toolName))
}

export function getPromptFeatureLabel(feature: ChatPromptFeatureId): string {
  return getPromptFeatureManifest(feature)?.label ?? feature
}

export {
  getToolCategoriesForPromptFeatures as getCategoriesForFeatures,
  getPromptFeaturesForToolCategories as getFeaturesForCategories,
  getRequiredPromptFeatureForTool as getRequiredFeatureForTool,
}
