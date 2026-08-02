import { useEffect, useState } from 'react'
import { Result } from '@velaros-ai/core/result'
import type { ToolOverview } from '@velaros-ai/core/types'

import type { AppResourcePluginCatalog } from '@velaros/ipc'

import type { ToolCatalogCategory } from '@components/business/tool'
import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import { useResult } from '@hooks/app/useResult'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import {
  AllAppResourceToolNames,
  buildAppResourceHiddenToolNames,
} from './appResourceToolVisibility'
import { buildToolCatalogCategories } from './toolSettingsViewModel'

export interface UseToolSettingsReturn {
  categories: ToolCatalogCategory[]
  stateMessage?: string
  permissionReview?: {
    title: string
    description: string
    actionLabel: string
    onConfirm: () => void
  }
}

export function useToolSettings(): UseToolSettingsReturn {
  const { locale, t } = useI18n()
  const { tools } = useAppConfig()
  const { isEnabled: isToolEnabled, setEnabled: setToolEnabled } = tools
  const [overview, setOverview] = useState<Nullable<ToolOverview>>(null)
  const [hiddenToolNames, setHiddenToolNames] = useState<ReadonlySet<string>>(
    () => new Set(AllAppResourceToolNames)
  )
  const { run, error } = useResult()

  useEffect(() => {
    void run(
      () => rendererIpc.settings.getToolOverview(),
      (data) => {
        setOverview(data)
      }
    )
  }, [run])

  useEffect(() => {
    let mounted = true
    const applyCatalog = (catalog: AppResourcePluginCatalog): void => {
      if (!mounted) return
      setHiddenToolNames(buildAppResourceHiddenToolNames(catalog))
    }

    void rendererIpc.settings.listAppResourcePlugins().then((result) => {
      if (!mounted) return

      Result.match(result, {
        ok: (catalog) => {
          applyCatalog(catalog)
        },
        fail: () => {
          setHiddenToolNames(new Set(AllAppResourceToolNames))
        },
      })
    })

    const unsubscribe = rendererIpc.settings.onAppResourcePluginsChanged(applyCatalog)

    return () => {
      mounted = false
      unsubscribe()
    }
  }, [])

  const categories = overview?.categories ?? []
  const permissionReview = tools.permissionReviewRequired
    ? {
        title: t('tools.permissionReviewTitle'),
        description: t('tools.permissionReviewDescription'),
        actionLabel: t('tools.permissionReviewAction'),
        onConfirm: () => {
          const knownToolNames = categories.flatMap((category) =>
            category.tools.map((tool) => tool.name)
          )
          void run(() => tools.confirmPermissionReview(knownToolNames), () => {})
        },
      }
    : undefined

  if (error)
    return {
      categories: [],
      stateMessage: error.message,
      permissionReview,
    }

  if (!overview || !categories.length)
    return {
      categories: [],
      stateMessage: t('tools.noOverview'),
      permissionReview,
    }

  return {
    categories: buildToolCatalogCategories({
      overview,
      locale,
      t,
      isToolEnabled,
      setToolEnabled,
      disabledToolMessageByName: tools.permissionReviewRequired
        ? new Map(
            categories.flatMap((category) =>
              category.tools.map((tool) => [tool.name, t('tools.permissionReviewToolDisabled')])
            )
          )
        : undefined,
      hiddenToolNames,
    }),
    permissionReview,
  }
}
