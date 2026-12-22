import { useCallback, useRef, useState } from 'react'
import type { FeatureInstallRequest } from '@velaros/ipc'

import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

import { useFeatureCatalog } from './useFeatureCatalog'

/** 导入、分发安装与卸载经过同一服务，重复点击不会并发发布。 */
export function useFeatureSettings() {
  const catalog = useFeatureCatalog()
  const [busy, setBusy] = useState(false)
  const [installation, setInstallation] = useState<FeatureInstallRequest>()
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
  const install = async (source: Omit<FeatureInstallRequest, 'requestId'>): Promise<void> => {
    const requestId = crypto.randomUUID()
    const request = { allowDependencyScripts: false, ...source, requestId }
    setInstallation(request)
    Result.unwrap(await rendererIpc.settings.installFeature(request))
  }
  return {
    ...catalog,
    busy,
    installation,
    install: (source: Omit<FeatureInstallRequest, 'requestId'>) => mutate(() => install(source)),
    importCodex: () =>
      mutate(async () => {
        const codexDirectory = Result.unwrap(await rendererIpc.system.pickDirectory())
        if (codexDirectory && catalog.mounted.current) await install({ codexDirectory })
      }),
    remove: (id: string) =>
      mutate(async () => Result.unwrap(await rendererIpc.settings.removeFeature(id))),
    cancel: async (): Promise<void> => {
      if (!installation) return
      try {
        Result.unwrap(await rendererIpc.settings.cancelFeatureInstall(installation.requestId))
      } catch (error) {
        catalog.showError(error)
      }
    },
  }
}
