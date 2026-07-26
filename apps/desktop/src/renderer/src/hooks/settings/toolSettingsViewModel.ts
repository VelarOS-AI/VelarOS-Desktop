import {
  getToolCategoryDescription,
  getToolCategoryLabel,
  getToolDescriptionText,
  getToolDisplayName,
  getToolPermissionDisplayName,
} from '@velaros-ai/conversation-ui'
import { isEmpty, optionalWhen, optionalWhenLazy } from '@velaros-ai/core'
import type { AppLocale, ToolOverview } from '@velaros-ai/core/types'

import { DesktopWorkspaceToolCategoryPresentation } from '@shared/capabilities/DesktopToolCategoryOverrides'
import { WorkspaceBundleMemberIds } from '@shared/capabilities/DesktopToolSpacePolicy'
import type { ToolCatalogCategory } from '@components/business/tool'
import type { MessageKey, TranslateParams } from '@/i18n'
import {
  projectToolCategoriesForConversationUi,
  projectToolPermissionsForConversationUi,
} from '@/runtime/conversation/projectProductConversationForUi'

type ToolOverviewCategory = ToolOverview['categories'][number]
type ToolOverviewItem = ToolOverviewCategory['tools'][number]
type ToolSettingsTranslator = (key: MessageKey, params?: TranslateParams) => string

interface BuildToolCatalogCategoriesArgs {
  overview: ToolOverview
  locale: AppLocale
  t: ToolSettingsTranslator
  isToolEnabled: (name: string) => boolean
  setToolEnabled: (name: string, enabled: boolean) => unknown
  disabledToolMessageByName?: ReadonlyMap<string, string>
  hiddenToolNames?: ReadonlySet<string>
}

const WorkspaceBundleMemberIdSet = new Set<string>(WorkspaceBundleMemberIds)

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

function formatCategoryCount(
  enabledCount: number,
  totalCount: number,
  t: ToolSettingsTranslator
): string {
  return t('tools.categoryEnabledCount', { enabled: enabledCount, total: totalCount })
}

function isWorkspaceBundleMember(id: string): boolean {
  return WorkspaceBundleMemberIdSet.has(id)
}

function buildToolCatalogItem(
  tool: ToolOverviewItem,
  args: Pick<
    BuildToolCatalogCategoriesArgs,
    'disabledToolMessageByName' | 'locale' | 't' | 'isToolEnabled' | 'setToolEnabled'
  >
) {
  const overridden = tool.registrationStatus === 'overridden'
  const disabledMessage = args.disabledToolMessageByName?.get(tool.name)
  const disabled = overridden || !!disabledMessage
  const baseMeta = formatToolMeta(tool, args.locale, args.t)

  return {
    id: tool.descriptorId ?? tool.name,
    name: getToolDisplayName(tool.name, args.locale),
    description: getToolDescriptionText(tool.name, args.locale, tool.description) ?? '',
    meta:
      [baseMeta, disabledMessage].filter((item): item is string => !!item).join(' · ') || undefined,
    enabled: !disabled && args.isToolEnabled(tool.name),
    disabled,
    overridden,
    onEnabledChange: (checked: boolean) => {
      if (!disabled) {
        void args.setToolEnabled(tool.name, checked)
      }
    },
  }
}

function buildCatalogCategory(
  entry: ToolOverviewCategory,
  args: Pick<
    BuildToolCatalogCategoriesArgs,
    | 'disabledToolMessageByName'
    | 'hiddenToolNames'
    | 'locale'
    | 't'
    | 'isToolEnabled'
    | 'setToolEnabled'
  >
): ToolCatalogCategory {
  const categoryId = projectToolCategoriesForConversationUi([entry.category.id])[0]
  const tools = entry.tools
    .filter((tool) => !args.hiddenToolNames?.has(tool.name))
    .map((tool) => buildToolCatalogItem(tool, args))
  const enabledCount = tools.filter((tool) => tool.enabled && !tool.overridden).length

  return {
    id: entry.category.id,
    title: categoryId
      ? getToolCategoryLabel(categoryId, args.locale, entry.category.label)
      : entry.category.label || entry.category.id,
    description:
      (categoryId
        ? getToolCategoryDescription(categoryId, args.locale, entry.category.description)
        : entry.category.description) || undefined,
    meta: formatCategoryCount(enabledCount, tools.length, args.t),
    tools,
  }
}

function buildWorkspaceCatalogCategory(
  entries: ToolOverviewCategory[],
  args: Pick<
    BuildToolCatalogCategoriesArgs,
    | 'disabledToolMessageByName'
    | 'hiddenToolNames'
    | 'locale'
    | 't'
    | 'isToolEnabled'
    | 'setToolEnabled'
  >
): Nullable<ToolCatalogCategory> {
  const entriesById = new Map(entries.map((entry) => [entry.category.id, entry]))
  const groups = WorkspaceBundleMemberIds.map((id) => entriesById.get(id))
    .filter((entry): entry is ToolOverviewCategory => !!entry)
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

  if (isEmpty(groups)) return null

  const tools = groups.flatMap((group) => group.tools)
  const enabledCount = tools.filter((tool) => tool.enabled && !tool.overridden).length
  const category = DesktopWorkspaceToolCategoryPresentation

  return {
    id: category.id,
    title: getToolCategoryLabel(category.id, args.locale, category.label),
    description:
      getToolCategoryDescription(category.id, args.locale, category.description) || undefined,
    meta: formatCategoryCount(enabledCount, tools.length, args.t),
    tools,
    groups,
  }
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
  const args = {
    locale,
    t,
    isToolEnabled,
    setToolEnabled,
    disabledToolMessageByName,
    hiddenToolNames,
  }
  const workspaceCategory = buildWorkspaceCatalogCategory(
    overview.categories.filter((entry) => isWorkspaceBundleMember(entry.category.id)),
    args
  )
  const result: ToolCatalogCategory[] = []
  let workspaceInserted = false

  overview.categories.forEach((entry) => {
    if (entry.category.id === 'workspace' || isWorkspaceBundleMember(entry.category.id)) {
      if (!workspaceInserted && workspaceCategory) {
        result.push(workspaceCategory)
        workspaceInserted = true
      }
      return
    }

    const category = buildCatalogCategory(entry, args)
    if (!isEmpty(category.tools)) result.push(category)
  })

  return result
}

export type { BuildToolCatalogCategoriesArgs }
