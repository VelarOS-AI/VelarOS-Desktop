import { useEffect, useState } from 'react'

import type { DesktopToolOverview } from '@velaros/ipc'

import type { ToolCatalogCategory } from '@components/business/tool'
import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import { useResult } from '@hooks/app/useResult'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import { buildToolCatalogCategories } from './toolSettingsViewModel'

interface UseToolSettingsReturn {
  categories: ToolCatalogCategory[]
  stateMessage?: string
}

export function useToolSettings(): UseToolSettingsReturn {
  const { locale, t } = useI18n()
  const { tools } = useAppConfig()
  const { isEnabled: isToolEnabled, setEnabled: setToolEnabled } = tools
  const [overview, setOverview] = useState<Nullable<DesktopToolOverview>>(null)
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
  if (error)
    return {
      categories: [],
      stateMessage: error.message,
    }

  if (!overview || !categories.length)
    return {
      categories: [],
      stateMessage: t('tools.noOverview'),
    }

  return {
    categories: buildToolCatalogCategories({
      overview,
      locale,
      t,
      isToolEnabled,
      setToolEnabled,
    }),
  }
}
