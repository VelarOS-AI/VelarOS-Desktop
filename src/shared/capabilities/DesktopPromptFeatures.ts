import { OfficeModId } from '@mods/office/identity'
import type { ChatPromptFeatureId, ToolCategoryId } from '@velaros-ai/agent/protocol'
import { normalizePromptFeatures as normalizeOpaquePromptFeatures } from '@velaros-ai/agent/protocol'
import type { AppResourcePluginId } from '@velaros/ipc'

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
  /** 插件未安装或停用时，输入栏必须把该能力入口与已选态一起移除。 */
  ownerPluginId?: AppResourcePluginId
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
    ownerPluginId: 'computeruse',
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

/** 返回当前 Mod/插件 owner 状态下必须从 composer 退场的能力。 */
export function getDesktopPromptFeaturesUnavailableForOwners(
  owners: {
    activeModIds: ReadonlySet<string>
    availablePluginIds: ReadonlySet<AppResourcePluginId>
  }
): ChatPromptFeatureId[] {
  return DesktopPromptFeatureDefinitions.filter(
    (definition) =>
      (definition.ownerModId && !owners.activeModIds.has(definition.ownerModId)) ||
      (definition.ownerPluginId && !owners.availablePluginIds.has(definition.ownerPluginId))
  ).map((definition) => definition.id)
}

/**
 * 服务端 prompt feature 可用性门：有 owner Mod 的能力必须以真实激活报告为准。
 *
 * Composer 隐藏只负责展示体验，所有会写入会话 feature 的主进程路径仍须经过此门，
 * 防止模型手工构造插件卡后绕过 Mod 启用态，产生没有工具实现的“幽灵能力”。
 */
export function isDesktopPromptFeatureAvailable(
  feature: ChatPromptFeatureId,
  owners: {
    isModActive: (modId: string) => boolean
    isPluginAvailable: (pluginId: AppResourcePluginId) => boolean
  }
): boolean {
  const definition = DesktopPromptFeatureById.get(feature)
  if (definition?.ownerModId && !owners.isModActive(definition.ownerModId)) return false
  if (definition?.ownerPluginId && !owners.isPluginAvailable(definition.ownerPluginId)) return false
  return true
}

/**
 * Desktop prompt feature 单源：目录成员去重后与按工作区常驻的内置协议合并。
 * Widget 覆盖系统、项目和浏览器工作区；HTML Live Preview 覆盖系统工作区。
 * 会话创建、持久化回读和能力回调统一经过此处。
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
