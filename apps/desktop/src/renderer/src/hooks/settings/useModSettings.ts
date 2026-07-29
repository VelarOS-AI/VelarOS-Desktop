import { useCallback, useEffect, useState } from 'react'

import type { SystemModOverview } from '@velaros/ipc'

import { useMemoizedFn } from '@hooks/generic'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

export interface ModSettingsViewModel {
  /** null = 首次读取尚未回来。 */
  overview: Nullable<SystemModOverview>
  busy: boolean
  message: Nullable<string>
  refresh: () => void
  installFromDirectory: () => void
  setEnabled: (id: string, enabled: boolean) => void
}

/**
 * mod 注册表设置页的视图模型。
 *
 * 读的是两级注册机的合并视图；启停与安装都只改 Kernel ModStore 的持久状态，
 * 领域轴要等重载才完全生效，因此 reloadRequired 一律转成用户可见提示。
 */
export function useModSettings(): ModSettingsViewModel {
  const { t } = useI18n()
  const [overview, setOverview] = useState<Nullable<SystemModOverview>>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<Nullable<string>>(null)

  const load = useCallback(async () => {
    const result = await rendererIpc.settings.listMods()
    if (!result.ok) {
      setMessage(result.error.message)
      return
    }
    setOverview(result.data)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const refresh = useMemoizedFn((): void => {
    void load()
  })

  const installFromDirectory = useMemoizedFn((): void => {
    setBusy(true)
    void rendererIpc.settings
      .installModFromDirectory()
      .then(async (result) => {
        if (!result.ok) {
          setMessage(result.error.message)
          return
        }
        const installed = t('settings.modsInstalled', { id: result.data.packId })
        setMessage(
          result.data.reloadRequired
            ? `${installed} ${t('settings.modsReloadRequired')}`
            : installed
        )
        await load()
      })
      .finally(() => setBusy(false))
  })

  const setEnabled = useMemoizedFn((id: string, enabled: boolean): void => {
    setBusy(true)
    void rendererIpc.settings
      .setModEnabled({ id, enabled })
      .then(async (result) => {
        if (!result.ok) {
          setMessage(result.error.message)
          return
        }
        if (result.data.reloadRequired) setMessage(t('settings.modsReloadRequired'))
        await load()
      })
      .finally(() => setBusy(false))
  })

  return { overview, busy, message, refresh, installFromDirectory, setEnabled }
}
