import type { AppLocale } from '@velaros-ai/agent/protocol'
import { isEmpty, optionalWhen, optionalWhenLazy } from '@velaros-ai/core'
import {
  getToolCategoryDescription,
  getToolCategoryLabel,
  getToolPermissionDisplayName,
} from '@velaros-ai/ui/conversation'

import type { DesktopToolOverview, DesktopToolResidencyMark } from '@velaros/ipc'

import type {
  ToolCatalogCategory,
  ToolCatalogGroup,
  ToolCatalogItem,
  ToolCatalogResidency,
} from '@components/business/tool'
import { getWorkspaceSpaceDescriptor } from '@components/business/workspace/workspaceSpaceDescriptors'
import type { MessageKey, TranslateParams } from '@/i18n'
import {
  projectToolCategoriesForConversationUi,
  projectToolPermissionsForConversationUi,
} from '@/runtime/conversation/projectProductConversationForUi'

import { type ToolCatalogCardSpec, ToolCatalogCardSpecs } from './toolCatalogLayout'

type ToolOverviewCategory = DesktopToolOverview['categories'][number]
type ToolOverviewItem = ToolOverviewCategory['tools'][number]
type ToolSettingsTranslator = (key: MessageKey, params?: TranslateParams) => string

interface BuildToolCatalogCategoriesArgs {
  overview: DesktopToolOverview
  locale: AppLocale
  t: ToolSettingsTranslator
  isToolEnabled: (name: string) => boolean
  setToolEnabled: (name: string, enabled: boolean) => unknown
  disabledToolMessageByName?: ReadonlyMap<string, string>
  hiddenToolNames?: ReadonlySet<string>
}

type BuildToolCatalogItemArgs = Pick<
  BuildToolCatalogCategoriesArgs,
  'disabledToolMessageByName' | 'locale' | 't' | 'isToolEnabled' | 'setToolEnabled'
> & { residencyByToolName: DesktopToolOverview['residencyByToolName'] }

type BuildCatalogCategoryArgs = BuildToolCatalogItemArgs &
  Pick<BuildToolCatalogCategoriesArgs, 'hiddenToolNames'>

/**
 * 结构化工具描述的首节前缀（`描述：…` / `适合：` / `禁止：` …，见 agent 包 ToolDescription 语法）。
 * 内置工具在注册时被硬门要求写成结构化描述；mod / 插件贡献的工具没有这道门，
 * 会交来一句裸描述。设置页把两者显示成同一种形状，缺前缀的当场补上。
 */
const ToolDescriptionSectionPrefix = '描述：'

function formatToolCatalogDescription(description: LooseOptional<string>): string {
  const trimmed = description?.trim() ?? ''
  if (!trimmed || trimmed.startsWith(ToolDescriptionSectionPrefix)) return trimmed

  return `${ToolDescriptionSectionPrefix}${trimmed}`
}

function formatPermissionMeta(
  permissions: ToolOverviewItem['permissions'],
  locale: AppLocale,
  t: ToolSettingsTranslator
): string | undefined {
  return optionalWhen(
    permissions.length,
    `${t('tools.permissionLabel')}：${permissions
      .map((permission) => {
        const projectedPermission = projectToolPermissionsForConversationUi([permission])[0]
        return projectedPermission
          ? getToolPermissionDisplayName(projectedPermission, locale)
          : permission
      })
      .join(' · ')}`
  )
}

function formatToolMeta(
  tool: ToolOverviewItem,
  locale: AppLocale,
  t: ToolSettingsTranslator
): string | undefined {
  const items = [
    formatPermissionMeta(tool.permissions, locale, t),
    optionalWhenLazy(tool.registrationStatus === 'overridden', () =>
      t('tools.overriddenByProvider', { provider: tool.overriddenByProviderId ?? 'unknown' })
    ),
  ].filter((item): item is string => !!item)

  return optionalWhenLazy(!isEmpty(items), () => items.join(' · '))
}

/**
 * 常驻徽标文案。
 *
 * 全局档不再展开空间列表：`global` 覆盖每个空间，列出来只会让人误以为它有空间边界。
 */
function formatToolResidency(
  mark: LooseOptional<DesktopToolResidencyMark>,
  t: ToolSettingsTranslator
): Nullable<ToolCatalogResidency> {
  if (!mark) return null
  if (mark.global) return { scope: 'global', label: t('tools.residentGlobal') }
  if (isEmpty(mark.spaces)) return null

  return {
    scope: 'space',
    label: t('tools.residentInSpaces', {
      spaces: mark.spaces
        .map((space) => t(getWorkspaceSpaceDescriptor(space).labelKey))
        .join(' · '),
    }),
  }
}

/**
 * 卡片 / 分组头部计数：启用数走全量口径，常驻数是分析工具面构成的抓手。
 *
 * 两个计数都按**未过滤**的工具集算——过滤只是看的方式，不该改变「这里有多少工具」的事实。
 */
function formatCategoryMeta(tools: readonly ToolCatalogItem[], t: ToolSettingsTranslator): string {
  const enabledCount = tools.filter((tool) => tool.enabled && !tool.overridden).length
  const residentCount = tools.filter((tool) => !!tool.residency).length

  return [
    t('tools.categoryEnabledCount', { enabled: enabledCount, total: tools.length }),
    optionalWhen(residentCount, t('tools.categoryResidentCount', { count: residentCount })),
  ]
    .filter((item): item is string => !!item)
    .join(' · ')
}

function buildToolCatalogItem(
  tool: ToolOverviewItem,
  args: BuildToolCatalogItemArgs
): ToolCatalogItem {
  const overridden = tool.registrationStatus === 'overridden'
  const disabledMessage = args.disabledToolMessageByName?.get(tool.name)
  const disabled = overridden || !!disabledMessage
  const baseMeta = formatToolMeta(tool, args.locale, args.t)
  const residency = formatToolResidency(args.residencyByToolName[tool.name], args.t)

  return {
    id: tool.descriptorId ?? tool.name,
    name: tool.name,
    description: formatToolCatalogDescription(tool.description),
    meta:
      [baseMeta, disabledMessage].filter((item): item is string => !!item).join(' · ') || undefined,
    enabled: !disabled && args.isToolEnabled(tool.name),
    disabled,
    overridden,
    residency,
    onEnabledChange: (checked: boolean) => {
      if (!disabled) {
        void args.setToolEnabled(tool.name, checked)
      }
    },
  }
}

/** 插件未安装等原因隐身的工具在这一层剔掉；后续所有计数与分组都基于剔除后的集合。 */
function buildCategoryToolItems(
  entry: ToolOverviewCategory,
  args: BuildCatalogCategoryArgs
): ToolCatalogItem[] {
  return entry.tools
    .filter((tool) => !args.hiddenToolNames?.has(tool.name))
    .map((tool) => buildToolCatalogItem(tool, args))
}

/**
 * 分类文案。
 *
 * 运行时分类 id 是开集（协议层就是 `string`，mod 能贡献新的），会话 UI 包的文案表是闭集：
 * 先过投影，认不出来的 id 回落概览自带的标签，而不是 cast 进包里。虚拟分类（`project` /
 * `system`）在概览里根本没有条目，回落参数缺席，文案只能来自 i18n——这也是它们的正常路径。
 */
function resolveCategoryTitle(
  categoryId: string,
  entry: LooseOptional<ToolOverviewCategory>,
  locale: AppLocale
): string {
  const presentationId = projectToolCategoriesForConversationUi([categoryId])[0]

  return presentationId
    ? getToolCategoryLabel(presentationId, locale, entry?.category.label)
    : entry?.category.label || categoryId
}

function resolveCategoryDescription(
  categoryId: string,
  entry: LooseOptional<ToolOverviewCategory>,
  locale: AppLocale
): string | undefined {
  const presentationId = projectToolCategoriesForConversationUi([categoryId])[0]

  return (
    (presentationId
      ? getToolCategoryDescription(presentationId, locale, entry?.category.description)
      : entry?.category.description) || undefined
  )
}

function buildCatalogCategory(
  entry: ToolOverviewCategory,
  args: BuildCatalogCategoryArgs
): ToolCatalogCategory {
  const tools = buildCategoryToolItems(entry, args)

  return {
    id: entry.category.id,
    title: resolveCategoryTitle(entry.category.id, entry, args.locale),
    description: resolveCategoryDescription(entry.category.id, entry, args.locale),
    meta: formatCategoryMeta(tools, args.t),
    tools,
  }
}

/** `by-category` 布局：每个成员运行时分类照原样成一组，组名/组描述直接复用分类文案。 */
function buildCategoryGroups(
  entries: readonly ToolOverviewCategory[],
  args: BuildCatalogCategoryArgs
): ToolCatalogGroup[] {
  return entries
    .map((entry) => {
      const category = buildCatalogCategory(entry, args)

      return {
        id: entry.category.id,
        title: category.title,
        description: category.description,
        meta: category.meta,
        tools: category.tools,
      }
    })
    .filter((group) => !isEmpty(group.tools))
}

/**
 * 按布局规格拼一张卡。
 *
 * 卡片文案默认查规格 id 对应的分类文案表；合并后语义已经不等于任何单个运行时分类时
 * （记忆 + 知识），才用规格上的 `titleKey` / `descriptionKey` 覆盖。
 */
function buildCardCategory(
  spec: ToolCatalogCardSpec,
  entriesById: ReadonlyMap<string, ToolOverviewCategory>,
  args: BuildCatalogCategoryArgs
): Nullable<ToolCatalogCategory> {
  const entries = spec.categoryIds
    .map((categoryId) => entriesById.get(categoryId))
    .filter((entry): entry is ToolOverviewCategory => !!entry)
  if (isEmpty(entries)) return null

  const selfEntry = entriesById.get(spec.id)
  const title = spec.titleKey
    ? args.t(spec.titleKey)
    : resolveCategoryTitle(spec.id, selfEntry, args.locale)
  const description = spec.descriptionKey
    ? args.t(spec.descriptionKey)
    : resolveCategoryDescription(spec.id, selfEntry, args.locale)

  if (spec.layout.kind === 'flat') {
    const tools = entries.flatMap((entry) => buildCategoryToolItems(entry, args))
    if (isEmpty(tools)) return null

    return { id: spec.id, title, description, meta: formatCategoryMeta(tools, args.t), tools }
  }

  const groups = buildCategoryGroups(entries, args)
  const tools = groups.flatMap((group) => group.tools)
  if (isEmpty(tools)) return null

  return { id: spec.id, title, description, meta: formatCategoryMeta(tools, args.t), tools, groups }
}

export function buildToolCatalogCategories({
  overview,
  locale,
  t,
  isToolEnabled,
  setToolEnabled,
  disabledToolMessageByName,
  hiddenToolNames,
}: BuildToolCatalogCategoriesArgs): ToolCatalogCategory[] {
  const args: BuildCatalogCategoryArgs = {
    locale,
    t,
    isToolEnabled,
    setToolEnabled,
    disabledToolMessageByName,
    hiddenToolNames,
    residencyByToolName: overview.residencyByToolName,
  }
  const entriesById = new Map(overview.categories.map((entry) => [entry.category.id, entry]))
  const laidOutCategoryIds = new Set<string>()
  const result: ToolCatalogCategory[] = []

  for (const spec of ToolCatalogCardSpecs) {
    laidOutCategoryIds.add(spec.id)
    for (const categoryId of spec.categoryIds) laidOutCategoryIds.add(categoryId)

    const card = buildCardCategory(spec, entriesById, args)
    if (card) result.push(card)
  }

  // 布局表没排到的运行时分类（第三方 mod 新贡献的类别）按概览原序补在末尾：
  // 漏配布局的后果只能是「排在最后」，不能是「整类从设置页消失」。
  for (const entry of overview.categories) {
    if (laidOutCategoryIds.has(entry.category.id)) continue

    const category = buildCatalogCategory(entry, args)
    if (!isEmpty(category.tools)) result.push(category)
  }

  return result
}

export type { BuildToolCatalogCategoriesArgs }
