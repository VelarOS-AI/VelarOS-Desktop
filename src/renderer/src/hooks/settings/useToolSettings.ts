import { useEffect, useState } from 'react'

import type { ToolOverview } from '@shared/types'
import type { ToolCatalogCategory } from '@components/business/tool'
import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useResult } from '@hooks/app/useResult'
import {
  getToolCategoryDescription,
  getToolCategoryLabel,
  getToolDescriptionText,
  getToolDisplayName,
  getToolPermissionDisplayName,
} from '@utils/tool/toolPresentation.utils'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

function formatPermissionMeta(
  permissions: ToolOverview['categories'][number]['tools'][number]['permissions'],
  locale: ReturnType<typeof useI18n>['locale'],
  t: ReturnType<typeof useI18n>['t']
): string | undefined {
  return optionalWhen(permissions.length, (`${t('tools.permissionLabel')}：${permissions
        .map((permission) => getToolPermissionDisplayName(permission, locale))
        .join(' · ')}`))
}

function formatToolMeta(
  tool: ToolOverview['categories'][number]['tools'][number],
  locale: ReturnType<typeof useI18n>['locale'],
  t: ReturnType<typeof useI18n>['t']
): string | undefined {
  const items = [
    formatPermissionMeta(tool.permissions, locale, t),
    optionalWhenLazy((tool.registrationStatus === 'overridden'), () => t('tools.overriddenByProvider', { provider: tool.overriddenByProviderId ?? 'unknown' })),
  ].filter((item): item is string => !!item)

  return optionalWhenLazy((!items.isEmpty), () => items.join(' · '))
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
  const { tools } = useSystemConfig()
  const { isEnabled: isToolEnabled, setEnabled: setToolEnabled } = tools
  const [overview, setOverview] = useState<Nullable<ToolOverview>>(null)
  const { run, error } = useResult()

  useEffect(() => {
    void run(
      () => rendererIpc.settings.getToolOverview(),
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
      const enabledCount = entry.tools.filter(
        (tool) => tool.registrationStatus !== 'overridden' && isToolEnabled(tool.name)
      ).length

      return {
        id: entry.category.id,
        title: getToolCategoryLabel(entry.category.id, locale, entry.category.label),
        description:
          getToolCategoryDescription(entry.category.id, locale, entry.category.description) ||
          undefined,
        meta: formatCategoryCount(enabledCount, entry.tools.length, t),
        tools: entry.tools.map((tool) => {
          const overridden = tool.registrationStatus === 'overridden'

          return {
            id: tool.descriptorId ?? tool.name,
            name: getToolDisplayName(tool.name, locale),
            description: getToolDescriptionText(tool.name, locale, tool.description) ?? '',
            meta: formatToolMeta(tool, locale, t) || undefined,
            enabled: !overridden && isToolEnabled(tool.name),
            disabled: overridden,
            overridden,
            onEnabledChange: (checked) => {
              if (!overridden) {
                void setToolEnabled(tool.name, checked)
              }
            },
          }
        }),
      }
    }),
  }
}
