import { useEffect, useState } from 'react'
import type { ToolOverview } from '@shared/types'
import type { ToolCatalogCategory } from '@/components/business/tool'
import { useSystemConfig } from '@/hooks/app/AppConfigProvider'
import { useResult } from '@/hooks/app/useResult'
import { useI18n } from '@/i18n'
import {
  getToolCategoryDescription,
  getToolCategoryLabel,
  getToolDescriptionText,
  getToolDisplayName,
  getToolPermissionDisplayName,
} from '@/utils/toolPresentation.utils'

function formatPermissionMeta(
  permissions: ToolOverview['categories'][number]['tools'][number]['permissions'],
  locale: ReturnType<typeof useI18n>['locale'],
  t: ReturnType<typeof useI18n>['t']
): string | undefined {
  return permissions.length
    ? `${t('tools.permissionLabel')}：${permissions
        .map((permission) => getToolPermissionDisplayName(permission, locale))
        .join(' · ')}`
    : undefined
}

function formatCategoryCount(
  enabledCount: number,
  totalCount: number,
  t: ReturnType<typeof useI18n>['t']
): string {
  return t('tools.categoryEnabledCount', { enabled: enabledCount, total: totalCount })
}

interface UseToolSettingsReturn {
  categories: ToolCatalogCategory[]
  stateMessage?: string
}

export function useToolSettings(): UseToolSettingsReturn {
  const { locale, t } = useI18n()
  const { isToolEnabled, setToolEnabled } = useSystemConfig()
  const [overview, setOverview] = useState<ToolOverview | null>(null)
  const { run, error } = useResult()

  useEffect(() => {
    void run(
      () => window.api.getToolOverview(),
      (data) => {
        setOverview(data)
      }
    )
  }, [run])

  const categories = overview?.categories ?? []

  if (error) {
    return {
      categories: [],
      stateMessage: error.message,
    }
  }

  if (!categories.length) {
    return {
      categories: [],
      stateMessage: t('tools.noOverview'),
    }
  }

  return {
    categories: categories.map((entry) => {
      const enabledCount = entry.tools.filter((tool) => isToolEnabled(tool.name)).length

      return {
        id: entry.category.id,
        title: getToolCategoryLabel(entry.category.id, locale, entry.category.label),
        description:
          getToolCategoryDescription(entry.category.id, locale, entry.category.description) ??
          undefined,
        meta: formatCategoryCount(enabledCount, entry.tools.length, t),
        tools: entry.tools.map((tool) => ({
          id: tool.name,
          name: getToolDisplayName(tool.name, locale),
          description: getToolDescriptionText(tool.name, locale, tool.description) ?? '',
          meta: formatPermissionMeta(tool.permissions, locale, t),
          enabled: isToolEnabled(tool.name),
          onEnabledChange: (checked) => {
            void setToolEnabled(tool.name, checked)
          },
        })),
      }
    }),
  }
}
