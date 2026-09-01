import { useEffect, useMemo, useState } from 'react'
import { Result } from '@velaros-ai/core/result'

import type {
  AppResourcePluginCatalog,
  AppResourcePluginSystemPermission,
} from '@velaros/ipc'
import { type AppResourcePluginId } from '@velaros/ipc'

import { rendererIpc, rendererIpcAvailable } from '@/ipc'

function getAvailableAppResourcePluginIds(
  catalog: AppResourcePluginCatalog
): ReadonlySet<AppResourcePluginId> {
  return new Set(
    catalog.plugins.filter((plugin) => plugin.status === 'available').map((plugin) => plugin.id)
  )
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

interface AppResourcePluginAvailabilitySnapshot {
  resolved: boolean
  availableIds: ReadonlySet<AppResourcePluginId>
  registeredSystemPermissions: ReadonlySet<AppResourcePluginSystemPermission>
}

export function useAppResourcePluginAvailabilitySnapshot(): AppResourcePluginAvailabilitySnapshot {
  const catalog = useAppResourcePluginCatalog()
  return useMemo(
    () => {
      const availablePlugins = catalog?.plugins.filter((plugin) => plugin.status === 'available') ?? []
      return {
        resolved: !!catalog,
        availableIds: catalog ? getAvailableAppResourcePluginIds(catalog) : new Set(),
        registeredSystemPermissions: new Set(
          availablePlugins.flatMap((plugin) => plugin.systemPermissions)
        ),
      }
    },
    [catalog]
  )
}
