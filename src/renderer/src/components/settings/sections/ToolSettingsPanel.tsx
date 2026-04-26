import { useEffect, useState, type ReactElement } from 'react'
import type { ToolOverview } from '@shared/types'
import { useSystemConfig } from '@/hooks/app/AppConfigProvider'
import {
  Checkbox,
  Disclosure,
  Stack,
} from '@/components/ui'
import { useResult } from '@/hooks/app/useResult'
import { useI18n } from '@/i18n'
import {
  getToolCategoryDescription,
  getToolCategoryLabel,
  getToolDescriptionText,
  getToolDisplayName,
  getToolPermissionDisplayName,
} from '@/utils/toolPresentation.utils'
import styles from '@/styles/ToolSettingsPanel.module.css'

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

function formatCategoryCount(enabledCount: number, totalCount: number, t: ReturnType<typeof useI18n>['t']): string {
  return t('tools.categoryEnabledCount', { enabled: enabledCount, total: totalCount })
}

export function ToolSettingsPanel(): ReactElement {
  const { locale, t } = useI18n()
  const { isToolEnabled, setToolEnabled } = useSystemConfig()
  const [overview, setOverview] = useState<ToolOverview | null>(null)
  const { run, error } = useResult()

  useEffect(() => {
    void run(
      () => window.api.getToolOverview(),
      (data) => {
        setOverview(data)
      },
    )
  }, [run])

  const categories = overview?.categories ?? []

  if (error) {
    return <p className={styles.stateText}>{error.message}</p>
  }

  if (!categories.length) {
    return <p className={styles.stateText}>{t('tools.noOverview')}</p>
  }

  return (
    <Stack gap="md">
      {categories.map((entry) => {
        const enabledCount = entry.tools.filter((tool) => isToolEnabled(tool.name)).length
        const categoryMeta = formatCategoryCount(enabledCount, entry.tools.length, t)

        return (
          <Disclosure
            key={entry.category.id}
            className={styles.categorySection}
            defaultOpen={false}
            description={getToolCategoryDescription(
              entry.category.id,
              locale,
              entry.category.description
            ) ?? undefined}
            meta={categoryMeta}
            showDot={false}
            title={getToolCategoryLabel(entry.category.id, locale, entry.category.label)}
          >
            {entry.tools.map((tool) => (
              <div
                key={tool.name}
                className={styles.toolRow}
              >
                <Stack className={styles.toolCopy} gap="xs">
                  <p className={styles.toolName}>{getToolDisplayName(tool.name, locale)}</p>
                  <p className={styles.toolDescription}>
                    {getToolDescriptionText(tool.name, locale, tool.description)}
                  </p>
                  {!!tool.permissions.length && (
                    <p className={styles.toolMeta}>
                      {formatPermissionMeta(tool.permissions, locale, t)}
                    </p>
                  )}
                </Stack>

                <Checkbox
                  className={styles.toolCheckbox}
                  checked={isToolEnabled(tool.name)}
                  size="sm"
                  onCheckedChange={(checked) => { void setToolEnabled(tool.name, checked) }}
                />
              </div>
            ))}
          </Disclosure>
        )
      })}
    </Stack>
  )
}
