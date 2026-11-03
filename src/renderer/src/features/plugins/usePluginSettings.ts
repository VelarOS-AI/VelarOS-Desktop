import { useCallback, useEffect, useRef, useState } from 'react'
import type { DesktopPlugin } from '@velaros/ipc'

import { Result } from '@velaros-ai/velaros/core/result'

import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { rendererIpc } from '@/ipc'

/** 安装一次完整插件，变更广播直接刷新已打开的窗口。 */
export function usePluginSettings() {
  const { locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [plugins, setPlugins] = useState<readonly DesktopPlugin[]>([])
  const [busy, setBusy] = useState(false)
  const [installation, setInstallation] = useState<string>()
  const mounted = useRef(false)
  const revision = useRef(0)
  const showError = useCallback(
    (error: unknown) => {
      messageLatest.current.error({
        title: tLatest.current('settings.pluginOperationFailed'),
        description: translateAppErrorMessage(locale, error),
      })
    },
    [locale, messageLatest, tLatest]
  )
  const refresh = useCallback(async () => {
    const current = ++revision.current
    try {
      const result = Result.unwrap(await rendererIpc.settings.listPlugins())
      if (mounted.current && current === revision.current) setPlugins(result)
    } catch (error) {
      if (mounted.current && current === revision.current) showError(error)
    }
  }, [showError])
  useEffect(() => {
    mounted.current = true
    const unsubscribe = rendererIpc.settings.onPluginsChanged(() => void refresh())
    void refresh()
    return () => {
      mounted.current = false
      unsubscribe()
    }
  }, [refresh])
  const mutate = useCallback(
    async (operation: () => Promise<unknown>) => {
      setBusy(true)
      try {
        await operation()
        await refresh()
      } catch (error) {
        showError(error)
      } finally {
        if (mounted.current) {
          setBusy(false)
          setInstallation(undefined)
        }
      }
    },
    [refresh, showError]
  )
  const install = (id: string): void => {
    const requestId = crypto.randomUUID()
    setInstallation(requestId)
    void mutate(async () =>
      Result.unwrap(await rendererIpc.settings.installPlugin({ id, requestId }))
    )
  }
  return {
    plugins,
    busy,
    installation,
    install,
    enable: (id: string, enabled: boolean) =>
      void mutate(async () =>
        Result.unwrap(await rendererIpc.settings.setPluginEnabled(id, enabled))
      ),
    remove: (id: string) =>
      void mutate(async () => Result.unwrap(await rendererIpc.settings.removePlugin(id))),
    cancel: async () => {
      if (installation) {
        try {
          Result.unwrap(await rendererIpc.settings.cancelPluginInstall(installation))
        } catch (error) {
          showError(error)
        }
      }
    },
  }
}
