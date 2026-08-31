import { useCallback, useEffect, useState } from 'react'

import type {
  SystemModArchiveScanReport,
  SystemModOverview,
  SystemOfficialModMarketCatalog,
} from '@velaros/ipc'

import { useMemoizedFn } from '@hooks/generic'
import { notifyShellModContributionsChanged } from '@utils/shell/shellContributionEvents'
import { translateAppErrorMessage, useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

interface ModSettingsViewModel {
  state: {
    /** null = 首次读取尚未回来。 */
    overview: Nullable<SystemModOverview>
    market: Nullable<SystemOfficialModMarketCatalog>
    busy: boolean
    message: Nullable<string>
    pendingImport: Nullable<SystemModArchiveScanReport>
  }
  actions: {
    refresh: () => void
    scanArchive: (path?: string) => void
    downloadMarketMod: (id: string) => void
    cancelImport: () => void
    installPendingImport: (grantedPermissions: readonly string[], trustConfirmed: boolean) => void
    setEnabled: (id: string, enabled: boolean) => void
    /** 两段式卸载第二段（§3.7）：clearData=false 保留数据，=true 清数据。 */
    uninstall: (id: string, clearData: boolean) => void
    /** 回滚到前一版本（版本化寻址保留的版本目录切回活跃）。 */
    rollback: (id: string) => void
    /** 安装后的常规管理只允许撤销已授予的 Ring 0 权限。 */
    revokePermission: (modId: string, permission: string) => void
  }
}

/**
 * mod 注册表设置页的视图模型。
 *
 * 读的是两级注册机的合并视图；启停与安装先落本地注册表再当场重新装载，
 * 只有装载没接住才回 reloadRequired，此时转成用户可见的重启提示。
 */
export function useModSettings(): ModSettingsViewModel {
  const { locale, t } = useI18n()
  const [overview, setOverview] = useState<Nullable<SystemModOverview>>(null)
  const [market, setMarket] = useState<Nullable<SystemOfficialModMarketCatalog>>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<Nullable<string>>(null)
  const [pendingImport, setPendingImport] = useState<Nullable<SystemModArchiveScanReport>>(null)

  const load = useCallback(async () => {
    const [overviewResult, marketResult] = await Promise.all([
      rendererIpc.settings.listMods(),
      rendererIpc.settings.listOfficialModMarket(),
    ])
    if (!overviewResult.ok) {
      setMessage(translateAppErrorMessage(locale, overviewResult.error))
      return
    }
    setOverview(overviewResult.data)
    setMarket(
      marketResult.ok
        ? marketResult.data
        : { generatedAt: Date.now(), available: false, entries: [] }
    )
    // 壳三轴（Dock / 右侧按钮 / 右侧栏）也吃这份快照：启停 mod 后界面上的注册项当场增删，
    // 不用重启，也不用第二条通知链（蓝图 §10.6「装了才出现」在壳轴上的落法）。
    notifyShellModContributionsChanged()
  }, [locale])

  useEffect(() => {
    void load()
  }, [load])

  const refresh = useMemoizedFn((): void => {
    void load()
  })

  const scanArchive = useMemoizedFn((path?: string): void => {
    setBusy(true)
    setMessage(null)
    void rendererIpc.settings
      .scanModArchive(path ? { path } : undefined)
      .then((result) => {
        if (!result.ok) {
          setMessage(translateAppErrorMessage(locale, result.error))
          return
        }
        setPendingImport(result.data)
      })
      .finally(() => setBusy(false))
  })

  const downloadMarketMod = useMemoizedFn((id: string): void => {
    setBusy(true)
    setMessage(null)
    void rendererIpc.settings
      .downloadOfficialMod({ id })
      .then((result) => {
        if (!result.ok) {
          setMessage(translateAppErrorMessage(locale, result.error))
          return
        }
        setPendingImport(result.data)
      })
      .finally(() => setBusy(false))
  })

  const cancelImport = useMemoizedFn((): void => setPendingImport(null))

  const installPendingImport = useMemoizedFn(
    (grantedPermissions: readonly string[], trustConfirmed: boolean): void => {
      const scan = pendingImport
      if (!scan) return
      setBusy(true)
      void rendererIpc.settings
        .installScannedModArchive({
          scanId: scan.scanId,
          digest: scan.digest,
          trustConfirmed,
          grantedPermissions,
          enable: true,
        })
        .then(async (result) => {
          if (!result.ok) {
            setMessage(translateAppErrorMessage(locale, result.error))
            return
          }
          setPendingImport(null)
          const installed = t('settings.modsInstalled', { id: result.data.packId })
          setMessage(
            result.data.reloadRequired
              ? `${installed} ${t('settings.modsReloadRequired')}`
              : installed
          )
          await load()
        })
        .finally(() => setBusy(false))
    }
  )

  const setEnabled = useMemoizedFn((id: string, enabled: boolean): void => {
    setBusy(true)
    void rendererIpc.settings
      .setModEnabled({ id, enabled })
      .then(async (result) => {
        if (!result.ok) {
          setMessage(translateAppErrorMessage(locale, result.error))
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
          setMessage(translateAppErrorMessage(locale, result.error))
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
          setMessage(translateAppErrorMessage(locale, result.error))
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
          setMessage(translateAppErrorMessage(locale, result.error))
          return
        }
        setMessage(t('settings.modsPermissionRevoked', { permission, id: modId }))
        await load()
      })
      .finally(() => setBusy(false))
  })

  return {
    state: { overview, market, busy, message, pendingImport },
    actions: {
      refresh,
      scanArchive,
      downloadMarketMod,
      cancelImport,
      installPendingImport,
      setEnabled,
      uninstall,
      rollback,
      revokePermission,
    },
  }
}
