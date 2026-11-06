import { useCallback, useRef, useState } from 'react'
import type { FeatureInstallRequest } from '@velaros/ipc'

import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

import { useFeatureCatalog } from './useFeatureCatalog'

/** 导入、分发安装、启停与卸载经过同一服务，重复点击不会并发发布。 */
export function useFeatureSettings() {
  const catalog = useFeatureCatalog()
  const [busy, setBusy] = useState(false)
  const [installation, setInstallation] = useState<string>()
  const pending = useRef(false)
  const mutate = useCallback(
    async (operation: () => Promise<unknown>): Promise<boolean> => {
      if (pending.current) return false
      pending.current = true
      setBusy(true)
      try {
        await operation()
        await catalog.refresh()
        return true
      } catch (error) {
        catalog.showError(error)
        return false
      } finally {
        pending.current = false
        if (catalog.mounted.current) {
          setBusy(false)
          setInstallation(undefined)
        }
      }
    },
    [catalog.refresh, catalog.showError, catalog.mounted]
  )
  const install = (source: Omit<FeatureInstallRequest, 'requestId'>): Promise<boolean> =>
    mutate(async () => {
      const requestId = crypto.randomUUID()
      setInstallation(requestId)
      Result.unwrap(
        await rendererIpc.settings.installFeature({
          allowDependencyScripts: true,
          ...source,
          requestId,
        })
      )
    })
  return {
    ...catalog,
    busy,
    installation,
    install,
    enable: (id: string, enabled: boolean) =>
      mutate(async () => Result.unwrap(await rendererIpc.settings.setFeatureEnabled(id, enabled))),
    remove: (id: string) =>
      mutate(async () => Result.unwrap(await rendererIpc.settings.removeFeature(id))),
    cancel: async (): Promise<void> => {
      if (!installation) return
      try {
        Result.unwrap(await rendererIpc.settings.cancelFeatureInstall(installation))
      } catch (error) {
        catalog.showError(error)
      }
    },
  }
}
