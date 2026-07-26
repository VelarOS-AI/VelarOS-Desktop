import { useEffect, useMemo, useState } from 'react'
import { Result } from '@velaros-ai/core/result'

import type { AppResourcePluginCatalog } from '@velaros/ipc'
import { type AppResourcePluginId } from '@velaros/ipc'

import { rendererIpc, rendererIpcAvailable } from '@/ipc'

export function getAvailableAppResourcePluginIds(
  catalog: AppResourcePluginCatalog
): ReadonlySet<AppResourcePluginId> {
  return new Set(
    catalog.plugins.filter((plugin) => plugin.status === 'available').map((plugin) => plugin.id)
  )
}

export function getInstalledAppResourcePluginIds(
  catalog: AppResourcePluginCatalog
): ReadonlySet<AppResourcePluginId> {
  return new Set(catalog.plugins.filter((plugin) => plugin.installed).map((plugin) => plugin.id))
}

function useAppResourcePluginCatalog(): Nullable<AppResourcePluginCatalog> {
  const [catalog, setCatalog] = useState<Nullable<AppResourcePluginCatalog>>(null)

  useEffect(() => {
    if (!rendererIpcAvailable) return

    let mounted = true
    const applyCatalog = (nextCatalog: AppResourcePluginCatalog): void => {
      if (mounted) setCatalog(nextCatalog)
    }

    void rendererIpc.settings.listAppResourcePlugins().then((result) => {
      if (!mounted) return
      Result.match(result, {
        ok: applyCatalog,
        fail: () => setCatalog(null),
      })
    })

    const unsubscribe = rendererIpc.settings.onAppResourcePluginsChanged(applyCatalog)
    return () => {
      mounted = false
      unsubscribe()
    }
  }, [])

  return catalog
}

export interface AppResourcePluginAvailabilitySnapshot {
  resolved: boolean
  availableIds: ReadonlySet<AppResourcePluginId>
}

export function useAppResourcePluginAvailabilitySnapshot(): AppResourcePluginAvailabilitySnapshot {
  const catalog = useAppResourcePluginCatalog()
  return useMemo(
    () => ({
      resolved: !!catalog,
      availableIds: catalog ? getAvailableAppResourcePluginIds(catalog) : new Set(),
    }),
    [catalog]
  )
}

/** 未经 catalog 明确确认的资源统一按不存在处理。 */
export function useAvailableAppResourcePluginIds(): ReadonlySet<AppResourcePluginId> {
  return useAppResourcePluginAvailabilitySnapshot().availableIds
}
