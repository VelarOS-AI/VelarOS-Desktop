import { normalizePromptFeatures as normalizeOpaquePromptFeatures } from '@velaros-ai/core/constants/promptFeatures'
import type { ChatPromptFeatureId, ToolCategoryId } from '@velaros-ai/core/types'

import { WorkspaceSpaceKind as Scope, type WorkspaceSpaceKind } from './DesktopCapabilityScopes'

interface DesktopPromptFeatureDefinition {
  id: ChatPromptFeatureId
  label: string
  categoryIds: readonly ToolCategoryId[]
  defaultForCategory?: boolean
  plugin?: boolean
  office?: boolean
  allowedScopes?: readonly WorkspaceSpaceKind[]
}

const SystemOnly = [Scope.System] as const

/**
 * Desktop 产品提示能力目录。
 *
 * Kernel 只接收不透明 feature id；具体标签、类别映射和空间限制由 Desktop
 * 与能力包在组装层共同定义。
 */
const DesktopPromptFeatureDefinitions: readonly DesktopPromptFeatureDefinition[] = [
  { id: 'plan', label: 'Plan', categoryIds: [] },
  { id: 'proposal', label: 'Proposal', categoryIds: [] },
  {
    id: 'office',
    label: 'Office',
    categoryIds: ['office'],
    defaultForCategory: true,
    plugin: true,
    office: true,
    allowedScopes: SystemOnly,
  },
  {
    id: 'office-document',
    label: 'Word',
    categoryIds: ['office'],
    plugin: true,
    office: true,
    allowedScopes: SystemOnly,
  },
  {
    id: 'office-spreadsheet',
    label: 'Excel',
    categoryIds: ['office'],
    plugin: true,
    office: true,
    allowedScopes: SystemOnly,
  },
  {
    id: 'office-presentation',
    label: 'PowerPoint',
    categoryIds: ['office'],
    plugin: true,
    office: true,
    allowedScopes: SystemOnly,
  },
  {
    id: 'office-pdf-convert',
    label: 'PDF Convert',
    categoryIds: ['office'],
    plugin: true,
    office: true,
    allowedScopes: SystemOnly,
  },
  {
    id: 'office-pdf-edit',
    label: 'PDF Edit',
    categoryIds: ['office'],
    plugin: true,
    office: true,
    allowedScopes: SystemOnly,
  },
  {
    id: 'office-latex-pdf',
    label: 'LaTeX PDF',
    categoryIds: ['office'],
    plugin: true,
    office: true,
    allowedScopes: SystemOnly,
  },
  {
    id: 'computer-use',
    label: 'Computer Use',
    categoryIds: ['computer-control'],
    defaultForCategory: true,
    plugin: true,
    allowedScopes: SystemOnly,
  },
  { id: 'html-artifact', label: 'HTML Live Preview', categoryIds: [], plugin: true },
  { id: 'widget', label: 'Widget', categoryIds: ['general'], plugin: true },
]

const DesktopPromptFeatureById = new Map(
  DesktopPromptFeatureDefinitions.map((definition) => [definition.id, definition])
)

const OfficeToolFeatureByName: Readonly<Record<string, ChatPromptFeatureId>> = {
  'office:create_word_document': 'office-document',
  'office:create_spreadsheet': 'office-spreadsheet',
  'office:create_presentation': 'office-presentation',
  'office:convert_word_to_pdf': 'office-pdf-convert',
  'office:convert_pdf_to_word': 'office-pdf-convert',
  'office:edit_pdf_document': 'office-pdf-edit',
  'office:create_latex_pdf': 'office-latex-pdf',
  'office:convert_document_to_markdown': 'office',
}

export const DesktopPluginPromptFeatures = DesktopPromptFeatureDefinitions.filter(
  (definition) => definition.plugin
).map((definition) => definition.id)

export function normalizeDesktopPromptFeatures(
  features: readonly ChatPromptFeatureId[] = []
): ChatPromptFeatureId[] {
  return normalizeOpaquePromptFeatures(features)
}

export function getDesktopPromptFeatureLabel(feature: ChatPromptFeatureId): string {
  return DesktopPromptFeatureById.get(feature)?.label ?? feature
}

export function getDesktopToolCategoriesForPromptFeatures(
  features: readonly ChatPromptFeatureId[] = []
): ToolCategoryId[] {
  return [
    ...new Set(
      normalizeDesktopPromptFeatures(features).flatMap(
        (feature) => DesktopPromptFeatureById.get(feature)?.categoryIds ?? []
      )
    ),
  ]
}

export function getDesktopPromptFeaturesForToolCategories(
  categories: readonly ToolCategoryId[] = []
): ChatPromptFeatureId[] {
  const categorySet = new Set(categories)
  return DesktopPromptFeatureDefinitions.filter(
    (definition) =>
      definition.defaultForCategory &&
      definition.categoryIds.some((categoryId) => categorySet.has(categoryId))
  ).map((definition) => definition.id)
}

export function getDesktopRequiredPromptFeatureForTool(
  toolName: string,
  categoryId?: LooseOptional<ToolCategoryId>
): Nullable<ChatPromptFeatureId> {
  const toolFeature = OfficeToolFeatureByName[toolName]
  if (toolFeature) return toolFeature
  if (categoryId === 'computer-control') return 'computer-use'
  return null
}

export function isDesktopOfficePromptFeature(feature: ChatPromptFeatureId): boolean {
  return !!DesktopPromptFeatureById.get(feature)?.office
}

export function filterDesktopPromptFeaturesForScope(
  features: readonly ChatPromptFeatureId[],
  scope: WorkspaceSpaceKind
): ChatPromptFeatureId[] {
  return normalizeDesktopPromptFeatures(features).filter((feature) => {
    const allowedScopes = DesktopPromptFeatureById.get(feature)?.allowedScopes
    return !allowedScopes || allowedScopes.includes(scope)
  })
}
