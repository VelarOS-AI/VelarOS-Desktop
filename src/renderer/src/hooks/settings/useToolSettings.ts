import { useEffect, useState } from 'react'

import { Result } from '@velaros/core/result'
import type { AppResourcePluginCatalog, ToolOverview } from '@velaros/core/types'

import type { ToolCatalogCategory } from '@components/business/tool'
import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useResult } from '@hooks/app/useResult'
import { type MessageKey, useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import { buildToolCatalogCategories } from './toolSettingsViewModel'

export interface UseToolSettingsReturn {
  categories: ToolCatalogCategory[]
  stateMessage?: string
}

export function useToolSettings(): UseToolSettingsReturn {
  const { locale, t } = useI18n()
  const { tools } = useSystemConfig()
  const { isEnabled: isToolEnabled, setEnabled: setToolEnabled } = tools
  const [overview, setOverview] = useState<Nullable<ToolOverview>>(null)
  const [disabledToolMessageByName, setDisabledToolMessageByName] = useState<
    ReadonlyMap<string, string>
  >(new Map())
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

    void rendererIpc.settings.listAppResourcePlugins().then((result) => {
      if (!mounted) return

      Result.match(result, {
        ok: (catalog) => {
          setDisabledToolMessageByName(buildResourceDisabledToolMessages(catalog, t))
        },
        fail: () => {
          setDisabledToolMessageByName(new Map())
        },
      })
    })

    return () => {
      mounted = false
    }
  }, [t])

  const categories = overview?.categories ?? []

  if (error) return {
      categories: [],
      stateMessage: error.message,
    }

  if (!overview || !categories.length) return {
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
      disabledToolMessageByName,
    }),
  }
}

type ResourceDisabledToolReasonKey =
  | 'settings.pluginReasonCodeGraphResourceMissing'
  | 'settings.pluginReasonMarkItDownResourceMissing'

function buildResourceDisabledToolMessages(
  catalog: AppResourcePluginCatalog,
  t: (key: ResourceDisabledToolReasonKey & MessageKey) => string
): ReadonlyMap<string, string> {
  const messages = new Map<string, string>()
  const codeGraph = catalog.plugins.find((plugin) => plugin.id === 'codegraph')
  const markItDown = catalog.plugins.find((plugin) => plugin.id === 'markitdown')

  if (codeGraph?.status !== 'available') {
    messages.set('code_graph', t('settings.pluginReasonCodeGraphResourceMissing'))
  }

  if (markItDown?.status !== 'available') {
    messages.set(
      'convert_document_to_markdown',
      t('settings.pluginReasonMarkItDownResourceMissing')
    )
  }

  return messages
}
