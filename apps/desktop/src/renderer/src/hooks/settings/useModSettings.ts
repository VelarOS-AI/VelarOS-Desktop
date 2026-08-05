import { useCallback, useEffect, useState } from 'react'

import type { SystemModOverview } from '@velaros/ipc'

import { useMemoizedFn } from '@hooks/generic'
import { notifyShellModContributionsChanged } from '@utils/shell/shellContributionEvents'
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
  /** 两段式卸载第二段（§3.7）：clearData=false 保留数据，=true 清数据。 */
  uninstall: (id: string, clearData: boolean) => void
  /** 回滚到前一版本（版本化寻址保留的版本目录切回活跃）。 */
  rollback: (id: string) => void
  /**
   * 撤销该 mod 的一位 Ring 0 权限。
   *
   * 只有撤销、没有授予：授予只在主进程 broker 的原生授权模态里发生（用户当场看着文案点同意）。
   * 渲染层多一个「授予」按钮就等于多一条绕过 Ring 0 的授权面。
   */
  revokePermission: (modId: string, permission: string) => void
}

/**
 * mod 注册表设置页的视图模型。
 *
 * 读的是两级注册机的合并视图；启停与安装先落本地注册表再当场重新装载，
 * 只有装载没接住才回 reloadRequired，此时转成用户可见的重启提示。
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
    // 壳三轴（Dock / 右侧按钮 / 右侧栏）也吃这份快照：启停 mod 后界面上的注册项当场增删，
    // 不用重启，也不用第二条通知链（蓝图 §10.6「装了才出现」在壳轴上的落法）。
    notifyShellModContributionsChanged()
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

  const uninstall = useMemoizedFn((id: string, clearData: boolean): void => {
    setBusy(true)
    void rendererIpc.settings
      .uninstallMod({ id, clearData })
      .then(async (result) => {
        if (!result.ok) {
          setMessage(result.error.message)
          return
        }
        setMessage(
          result.data.preserved
            ? t('settings.modsUninstalledPreserved', { id })
            : t('settings.modsUninstalledCleared', { id })
        )
        await load()
      })
      .finally(() => setBusy(false))
  })

  const rollback = useMemoizedFn((id: string): void => {
    setBusy(true)
    void rendererIpc.settings
      .rollbackMod({ id })
      .then(async (result) => {
        if (!result.ok) {
          setMessage(result.error.message)
          return
        }
        const rolledBack = t('settings.modsRolledBack', { id })
        setMessage(
          result.data.reloadRequired
            ? `${rolledBack} ${t('settings.modsReloadRequired')}`
            : rolledBack
        )
        await load()
      })
      .finally(() => setBusy(false))
  })

  const revokePermission = useMemoizedFn((modId: string, permission: string): void => {
    setBusy(true)
    void rendererIpc.settings
      .revokeModPermission({ modId, permission })
      .then(async (result) => {
        if (!result.ok) {
          setMessage(result.error.message)
          return
        }
        setMessage(t('settings.modsPermissionRevoked', { permission, id: modId }))
        await load()
      })
      .finally(() => setBusy(false))
  })

  return {
    overview,
    busy,
    message,
    refresh,
    installFromDirectory,
    setEnabled,
    uninstall,
    rollback,
    revokePermission,
  }
}
