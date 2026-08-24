import { ComputerUseModId } from '@mods/computer-use/identity'
import { OfficeModId } from '@mods/office/identity'
import type { ChatPromptFeatureId, ToolCategoryId } from '@velaros-ai/agent/protocol'
import { normalizePromptFeatures as normalizeOpaquePromptFeatures } from '@velaros-ai/agent/protocol'

import { WorkspaceSpaceKind as Scope, type WorkspaceSpaceKind } from './DesktopCapabilityScopes'

interface DesktopPromptFeatureDefinition {
  id: ChatPromptFeatureId
  label: string
  categoryIds: readonly ToolCategoryId[]
  defaultForCategory?: boolean
  /** 宿主常驻协议，只参与运行时装配，不进入用户可选的插件能力面。 */
  builtIn?: boolean
  plugin?: boolean
  office?: boolean
  /** 关闭对应 Mod 时，输入栏必须把该能力入口与已选态一起移除。 */
  ownerModId?: string
  allowedScopes?: readonly WorkspaceSpaceKind[]
}

const SystemOnly = [Scope.System] as const
const BuiltInWidgetScopes = [Scope.System, Scope.Project, Scope.Browser] as const

/**
 * Desktop 产品提示能力目录（**只含能力**）。
 *
 * Kernel 只接收不透明 feature id；具体标签、类别映射和空间限制由 Desktop
 * 与能力包在组装层共同定义。
 *
 * 2026-08-06 拆轴：`plan` 从本目录移出——它是执行模式不是能力，轴在
 * `ExecutionModeId`（`@velaros-ai/agent/protocol`）。因此本目录的归一
 * （{@link normalizeDesktopPromptFeatures}「剥除未登记 id」）会顺手把存量会话里
 * 粘着的 `plan` 从能力轴剥掉——模式那一半已由 `resolveStoredChatSessionFields` 折进模式轴，
 * 两条路径合起来即完成存量迁移。
 */
const DesktopPromptFeatureDefinitions: readonly DesktopPromptFeatureDefinition[] = [
  {
    id: 'office',
    label: 'Office',
    categoryIds: ['office'],
    defaultForCategory: true,
    plugin: true,
    office: true,
    ownerModId: OfficeModId,
    allowedScopes: SystemOnly,
  },
  {
    id: 'office-document',
    label: 'Word',
    categoryIds: ['office'],
    plugin: true,
    office: true,
    ownerModId: OfficeModId,
    allowedScopes: SystemOnly,
  },
  {
    id: 'office-spreadsheet',
    label: 'Excel',
    categoryIds: ['office'],
    plugin: true,
    office: true,
    ownerModId: OfficeModId,
    allowedScopes: SystemOnly,
  },
  {
    id: 'office-presentation',
    label: 'PowerPoint',
    categoryIds: ['office'],
    plugin: true,
    office: true,
    ownerModId: OfficeModId,
    allowedScopes: SystemOnly,
  },
  {
    id: 'office-pdf-convert',
    label: 'PDF Convert',
    categoryIds: ['office'],
    plugin: true,
    office: true,
    ownerModId: OfficeModId,
    allowedScopes: SystemOnly,
  },
  {
    id: 'office-pdf-edit',
    label: 'PDF Edit',
    categoryIds: ['office'],
    plugin: true,
    office: true,
    ownerModId: OfficeModId,
    allowedScopes: SystemOnly,
  },
  {
    id: 'office-latex-pdf',
    label: 'LaTeX PDF',
    categoryIds: ['office'],
    plugin: true,
    office: true,
    ownerModId: OfficeModId,
    allowedScopes: SystemOnly,
  },
  {
    id: 'computer-use',
    label: 'Computer Use',
    categoryIds: ['computer-control'],
    defaultForCategory: true,
    plugin: true,
    ownerModId: ComputerUseModId,
    allowedScopes: SystemOnly,
  },
  {
    id: 'widget',
    label: 'Widget',
    categoryIds: ['interaction'],
    builtIn: true,
    allowedScopes: BuiltInWidgetScopes,
  },
  {
    id: 'html-artifact',
    label: 'HTML Live Preview',
    categoryIds: [],
    builtIn: true,
    allowedScopes: SystemOnly,
  },
  // 「AI 操控编辑器」仍在开发中（输入区开关硬关着），但 id 已经在会话投影两处白名单里流转；
  // 归一改成「按目录剥除未登记 id」后，不登记它等于把开发中的开关静默剥掉。
  { id: 'workbench-editor', label: 'Workbench Editor Control', categoryIds: [] },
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

/** 返回当前 Mod 激活集合下必须从 composer 退场的能力。 */
export function getDesktopPromptFeaturesUnavailableForActiveMods(
  activeModIds: ReadonlySet<string>
): ChatPromptFeatureId[] {
  return DesktopPromptFeatureDefinitions.filter(
    (definition) => definition.ownerModId && !activeModIds.has(definition.ownerModId)
  ).map((definition) => definition.id)
}

/**
 * Desktop 侧 prompt-feature 归一：去重 + **剥除不在本目录里的 id**。
 *
 * 目录是封闭集（mod 不贡献 feature 轴），因此「不在目录里」只可能来自两种来源：存量会话
 * 粘着的已退役 id（如 2026-08-05 处决的 `proposal`），或模型可影响的工具结果乱写。两者都
 * 必须在归一处一刀剥掉——留着会让输入区显示一个点不亮的芯片，或让会话粘性把死 id 一路
 * 传给内核。剥除是幂等的，用户手动重新开启的合法 feature 不受影响。
 */
/**
 * **内置呈现协议**：不再是用户开关，模型/技能判断该出就出（2026-08-21 产品裁决）。
 *
 * `widget` 与 `html-artifact` 曾是「+」菜单里「渲染」那层子菜单的两个勾。判决：制品该由技能
 * 自动触发——要先翻两层菜单打勾，模型才被告知能出一张图/一个小组件，等于把能力藏在用户
 * 记不住的地方。菜单那一层已整块删除（组件库侧 `filterComposerMenuPluginOptions`），
 * 这里把它们**钉成内置协议**，否则删掉开关等于把渲染链路一起删了。Widget 在系统、项目、
 * 浏览器工作区常驻；HTML Live Preview 只在系统工作区常驻。它们不进入
 * {@link DesktopPluginPromptFeatures}，也不会出现在“本轮已选能力”里。
 *
 * 放在归一函数里而不是各调用点各加一次：会话工厂、持久化回读、能力回调三条路都过这里，
 * 加在别处必然有一条漏掉（漏掉的表现是「某些会话出不了制品」，而且看不出为什么）。
 */
const BuiltInDesktopPromptFeatures = DesktopPromptFeatureDefinitions.filter(
  (definition) => definition.builtIn
).map((definition) => definition.id)

export function normalizeDesktopPromptFeatures(
  features: readonly ChatPromptFeatureId[] = []
): ChatPromptFeatureId[] {
  return normalizeOpaquePromptFeatures([...features, ...BuiltInDesktopPromptFeatures]).filter(
    (feature) => DesktopPromptFeatureById.has(feature)
  )
}

export function getDesktopPromptFeatureLabel(feature: ChatPromptFeatureId): string {
  return DesktopPromptFeatureById.get(feature)?.label ?? feature
}

export function shouldDescribeDesktopPromptFeatureAsSelected(
  feature: ChatPromptFeatureId
): boolean {
  return !DesktopPromptFeatureById.get(feature)?.builtIn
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
