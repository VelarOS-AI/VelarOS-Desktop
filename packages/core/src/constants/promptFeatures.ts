import type { ChatPromptFeatureId, ToolCategoryId } from '../types'

import { getToolPromptFeatureGate as getRequiredPromptFeatureForTool } from './toolMetadataCatalog'

export type PromptFeatureIconId =
  | 'office'
  | 'computer'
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
  parentId?: ChatPromptFeatureId
  pluginFeature?: boolean
  categoryDefault?: boolean
  runtimeClosable?: boolean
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
    id: 'proposal',
    label: 'Proposal',
    labelKey: 'chat.composerProposalMode',
    iconId: 'widget',
    toolCategoryIds: [],
    runtimeClosable: true,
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
    parentId: 'office',
    pluginFeature: true,
  },
  {
    id: 'office-spreadsheet',
    label: 'Excel',
    labelKey: 'chat.composerPluginSpreadsheets',
    iconId: 'spreadsheet',
    toolCategoryIds: ['office'],
    parentId: 'office',
    pluginFeature: true,
  },
  {
    id: 'office-presentation',
    label: 'PowerPoint',
    labelKey: 'chat.composerPluginPresentations',
    iconId: 'presentation',
    toolCategoryIds: ['office'],
    parentId: 'office',
    pluginFeature: true,
  },
  {
    id: 'office-pdf-convert',
    label: 'PDF Convert',
    labelKey: 'chat.composerPluginPdfConvert',
    iconId: 'pdf',
    toolCategoryIds: ['office'],
    parentId: 'office',
    pluginFeature: true,
  },
  {
    id: 'office-pdf-edit',
    label: 'PDF Edit',
    labelKey: 'chat.composerPluginPdfEdit',
    iconId: 'pdf',
    toolCategoryIds: ['office'],
    parentId: 'office',
    pluginFeature: true,
  },
  {
    id: 'office-latex-pdf',
    label: 'LaTeX PDF',
    labelKey: 'chat.composerPluginLatexPdf',
    iconId: 'latex',
    toolCategoryIds: ['office'],
    parentId: 'office',
    pluginFeature: true,
  },
  {
    id: 'computer-use',
    label: 'Computer Use',
    labelKey: 'chat.composerPluginComputerUse',
    iconId: 'computer',
    toolCategoryIds: ['computer-control'],
    pluginFeature: true,
    categoryDefault: true,
  },
  {
    id: 'html-artifact',
    label: 'HTML Artifact',
    labelKey: 'chat.composerHtmlArtifacts',
    iconId: 'widget',
    toolCategoryIds: [],
  },
  {
    id: 'workbench-editor',
    label: 'Workbench Editor Control',
    labelKey: 'chat.composerWorkbenchEditorControl',
    iconId: 'widget',
    toolCategoryIds: [],
  },
  {
    id: 'widget',
    label: 'Widget',
    labelKey: 'chat.composerPluginWidget',
    iconId: 'widget',
    toolCategoryIds: ['general'],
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
  return !!feature.pluginFeature
}

function isDefaultCategoryPromptFeature(feature: PromptFeatureManifest): boolean {
  return !!feature.categoryDefault
}

export const PromptFeatureOrder = PromptFeatureManifests.map((feature) => feature.id)
export const OfficePromptFeatures = PromptFeatureManifests.filter(isOfficeChildPromptFeature).map(
  (feature) => feature.id
)
export const PluginPromptFeatures = PromptFeatureManifests.filter(
  isPluginPromptFeatureManifest
).map((feature) => feature.id)
export const RuntimeClosablePromptFeatures = PromptFeatureManifests.filter(
  (feature) => !!feature.runtimeClosable
).map((feature) => feature.id)
export const DefaultEnabledPromptFeatures = ['widget'] as const satisfies readonly ChatPromptFeatureId[]

const PromptFeatureManifestMap = new Map(
  PromptFeatureManifests.map((feature) => [feature.id, feature])
)
export function getPromptFeatureManifest(
  featureId: ChatPromptFeatureId
): Nullable<PromptFeatureManifest> {
  return toNullable(PromptFeatureManifestMap.get(featureId))
}

export function isOfficePromptFeature(feature: ChatPromptFeatureId): boolean {
  return feature === 'office' || OfficePromptFeatures.includes(feature)
}

/**
 * 渲染端流式 `<artifact>` 协议解析器的开关必须镜像本 feature：
 * 曾在所有流启动点写死 false,导致模型按协议输出的 HTML 全部降级成 markdown 文本渲染。
 */
export function hasHtmlArtifactPromptFeature(
  features: LooseOptional<readonly ChatPromptFeatureId[]>
): boolean {
  return !!features?.includes('html-artifact')
}

export function normalizePromptFeatures(
  features: readonly ChatPromptFeatureId[] = []
): ChatPromptFeatureId[] {
  const selected = new Set(features)
  return PromptFeatureOrder.filter(
    (feature): feature is ChatPromptFeatureId => selected.has(feature)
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

export function getPromptFeatureLabel(feature: ChatPromptFeatureId): string {
  return getPromptFeatureManifest(feature)?.label ?? feature
}

export {
  getToolCategoriesForPromptFeatures as getCategoriesForFeatures,
  getPromptFeaturesForToolCategories as getFeaturesForCategories,
  getRequiredPromptFeatureForTool as getRequiredFeatureForTool,
  getRequiredPromptFeatureForTool,
}
