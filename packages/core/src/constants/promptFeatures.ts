import type { ChatPromptFeatureId, ToolCategoryId } from '../types'
import { toNullable } from '../utils/nullish.js'

import { getToolPromptFeatureGate as getRequiredPromptFeatureForTool } from './toolMetadataCatalog'
import { WorkspaceSpaceKind } from './workspaceSpaces'

export type PromptFeatureIconId =
  | 'office'
  | 'computer'
  | 'html'
  | 'widget'
  | 'word'
  | 'spreadsheet'
  | 'presentation'
  | 'pdf'
  | 'latex'

export interface PromptFeatureManifest {
  id: ChatPromptFeatureId
  label: string
  /** 面向 Agent 的能力边界说明；只描述能做什么，不代表当前已经启用。 */
  description?: string
  labelKey: string
  iconId: PromptFeatureIconId
  toolCategoryIds: readonly ToolCategoryId[]
  parentId?: ChatPromptFeatureId
  pluginFeature?: boolean
  categoryDefault?: boolean
  runtimeClosable?: boolean
  /** 不填表示跨工作区可用；有值时只允许出现在列出的工作区。 */
  allowedWorkspaceSpaces?: readonly WorkspaceSpaceKind[]
}

export interface PromptFeatureGroupManifest {
  id: string
  featureIds: readonly ChatPromptFeatureId[]
  labelKey: string
  iconId: PromptFeatureIconId
  parentId?: ChatPromptFeatureId
}

const DailyWorkspaceOnly = [WorkspaceSpaceKind.System] as const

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
    description: '创建、编辑、预览和转换 Word、Excel、PowerPoint、PDF 与 LaTeX PDF 文件。',
    labelKey: 'chat.composerPluginOffice',
    iconId: 'office',
    toolCategoryIds: ['office'],
    pluginFeature: true,
    categoryDefault: true,
    allowedWorkspaceSpaces: DailyWorkspaceOnly,
  },
  {
    id: 'office-document',
    label: 'Word',
    labelKey: 'chat.composerPluginDocuments',
    iconId: 'word',
    toolCategoryIds: ['office'],
    parentId: 'office',
    pluginFeature: true,
    allowedWorkspaceSpaces: DailyWorkspaceOnly,
  },
  {
    id: 'office-spreadsheet',
    label: 'Excel',
    labelKey: 'chat.composerPluginSpreadsheets',
    iconId: 'spreadsheet',
    toolCategoryIds: ['office'],
    parentId: 'office',
    pluginFeature: true,
    allowedWorkspaceSpaces: DailyWorkspaceOnly,
  },
  {
    id: 'office-presentation',
    label: 'PowerPoint',
    labelKey: 'chat.composerPluginPresentations',
    iconId: 'presentation',
    toolCategoryIds: ['office'],
    parentId: 'office',
    pluginFeature: true,
    allowedWorkspaceSpaces: DailyWorkspaceOnly,
  },
  {
    id: 'office-pdf-convert',
    label: 'PDF Convert',
    labelKey: 'chat.composerPluginPdfConvert',
    iconId: 'pdf',
    toolCategoryIds: ['office'],
    parentId: 'office',
    pluginFeature: true,
    allowedWorkspaceSpaces: DailyWorkspaceOnly,
  },
  {
    id: 'office-pdf-edit',
    label: 'PDF Edit',
    labelKey: 'chat.composerPluginPdfEdit',
    iconId: 'pdf',
    toolCategoryIds: ['office'],
    parentId: 'office',
    pluginFeature: true,
    allowedWorkspaceSpaces: DailyWorkspaceOnly,
  },
  {
    id: 'office-latex-pdf',
    label: 'LaTeX PDF',
    labelKey: 'chat.composerPluginLatexPdf',
    iconId: 'latex',
    toolCategoryIds: ['office'],
    parentId: 'office',
    pluginFeature: true,
    allowedWorkspaceSpaces: DailyWorkspaceOnly,
  },
  {
    id: 'computer-use',
    label: 'Computer Use',
    description: '观察屏幕并操作原生桌面应用，包括点击、输入和快捷键；高影响动作需要用户确认。',
    labelKey: 'chat.composerPluginComputerUse',
    iconId: 'computer',
    toolCategoryIds: ['computer-control'],
    pluginFeature: true,
    categoryDefault: true,
    allowedWorkspaceSpaces: DailyWorkspaceOnly,
  },
  {
    id: 'html-artifact',
    label: 'HTML Live Preview',
    description: '在对话中生成可实时预览的轻量 HTML 或 SVG 页面、卡片和轻交互内容。',
    labelKey: 'chat.composerHtmlArtifacts',
    iconId: 'html',
    toolCategoryIds: [],
    pluginFeature: true,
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
    description: '在对话中渲染复杂图表、数据界面、多状态交互、Canvas 或 WebGL 组件。',
    labelKey: 'chat.composerPluginWidget',
    iconId: 'widget',
    toolCategoryIds: ['general'],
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
export const DefaultEnabledPromptFeatures = [
  'widget',
] as const satisfies readonly ChatPromptFeatureId[]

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
  return PromptFeatureOrder.filter((feature): feature is ChatPromptFeatureId =>
    selected.has(feature)
  )
}

export function isPromptFeatureAvailableInWorkspace(
  featureId: ChatPromptFeatureId,
  workspaceSpace: WorkspaceSpaceKind
): boolean {
  const allowedWorkspaceSpaces = getPromptFeatureManifest(featureId)?.allowedWorkspaceSpaces
  return !allowedWorkspaceSpaces || allowedWorkspaceSpaces.includes(workspaceSpace)
}

export function filterPromptFeaturesForWorkspace(
  features: readonly ChatPromptFeatureId[] = [],
  workspaceSpace: WorkspaceSpaceKind
): ChatPromptFeatureId[] {
  return normalizePromptFeatures(features).filter((feature) =>
    isPromptFeatureAvailableInWorkspace(feature, workspaceSpace)
  )
}

export function getUnavailablePromptFeaturesForWorkspace(
  workspaceSpace: WorkspaceSpaceKind
): ChatPromptFeatureId[] {
  return PromptFeatureOrder.filter(
    (feature) => !isPromptFeatureAvailableInWorkspace(feature, workspaceSpace)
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
