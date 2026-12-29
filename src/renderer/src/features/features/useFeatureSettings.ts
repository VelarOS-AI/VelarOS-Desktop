import { useCallback, useEffect, useRef, useState } from 'react'
import type { FeatureExportSelection, FeatureInstallRequest } from '@velaros/ipc'

import { useLatest, useUnmountedRef } from 'ahooks'

import { isPlainObject, Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { rendererIpc, resolveDroppedFilePath } from '@/ipc'
import { userFacingError } from '@shared/UserFacingError'

import { featureCatalogStore } from './featureCatalogStore'
import { useFeatureInstallProgress } from './useFeatureInstallProgress'
import { useLocalizedFeatureCatalog } from './useLocalizedFeatureCatalog'

/** 导入、分发安装与卸载经过同一服务，重复点击不会并发发布。 */
export function useFeatureSettings(revealReference?: (id: string) => void) {
  const catalog = useLocalizedFeatureCatalog()
  const progressById = useFeatureInstallProgress()
  const unmounted = useUnmountedRef()
  const { locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const localeLatest = useLatest(locale)
  const showError = useCallback(
    (error: unknown) => {
      if (!unmounted.current)
        messageLatest.current.error({
          title: tLatest.current('settings.featureOperationFailed'),
          description: translateAppErrorMessage(localeLatest.current, error),
        })
    },
    [localeLatest, messageLatest, tLatest, unmounted]
  )
  useEffect(() => {
    if (catalog.failed) showError(catalog.error)
  }, [catalog.failed, catalog.error, showError])
  const refreshDistributions =
    useRef<Nullable<ReturnType<typeof rendererIpc.settings.refreshFeatureDistributions>>>(null)
  useEffect(() => {
    let active = true
    refreshDistributions.current ??= rendererIpc.settings.refreshFeatureDistributions()
    void refreshDistributions.current
      .then((result) => {
        if (active && result.ok) return catalog.refresh()
      })
      .catch(() => Log.tag('FeatureSettings').debug('分发目录刷新不可用，继续使用本机目录'))
    return () => {
      active = false
    }
  }, [catalog.refresh])
  useEffect(() => {
    const recheck = () => void catalog.refresh()
    window.addEventListener('focus', recheck)
    return () => window.removeEventListener('focus', recheck)
  }, [catalog.refresh])
  const [busy, setBusy] = useState(false)
  const [installation, setInstallation] = useState<FeatureInstallRequest>()
  const pending = useRef(false)
  const run = useCallback(
    async (operation: () => Promise<unknown>): Promise<boolean> => {
      if (pending.current) return false
      pending.current = true
      setBusy(true)
      try {
        await operation()
        return true
      } catch (error) {
        showError(error)
        return false
      } finally {
        pending.current = false
        if (!unmounted.current) {
          setBusy(false)
          setInstallation(undefined)
        }
      }
    },
    [showError, unmounted]
  )
  const refreshAfter = async (receipt: Promise<Result<void>>): Promise<void> => {
    Result.unwrap(await receipt)
    if (!unmounted.current) await catalog.refresh()
  }
  const install = async (source: Omit<FeatureInstallRequest, 'requestId'>): Promise<void> => {
    const requestId = crypto.randomUUID()
    const request = { allowDependencyScripts: false, ...source, requestId }
    setInstallation(request)
    const result = await rendererIpc.settings.installFeature(request)
    const reference =
      !result.ok && request.path && result.error.code === 'UNAVAILABLE'
        ? result.error.context?.featureReference
        : undefined
    if (reference === undefined) Result.unwrap(result)
    if (unmounted.current) return
    await catalog.refresh()
    if (reference === undefined || unmounted.current) return
    const { features, status } = featureCatalogStore.getSnapshot()
    const target =
      status === 'ready' &&
      isPlainObject(reference) &&
      features.find(
        (feature) =>
          feature.id === reference.id &&
          ((reference.source === 'builtin' && feature.builtin && feature.installed) ||
            (reference.source === 'official' &&
              feature.distributionId &&
              feature.id === `@velaros-ai/skill-${feature.distributionId}`))
      )
    if (!target)
      throw userFacingError('UNAVAILABLE', 'Feature reference is unavailable in this catalog', {
        key: 'settings.featureReferenceUnavailable',
      })
    revealReference?.(target.id)
  }
  // 重开设置时从主进程快照恢复操作目标，避免把暂停中的请求遗留在安装队列里。
  const activeRequestId =
    installation?.requestId ??
    Array.from(progressById.values()).find((entry) => entry.requestId)?.requestId
  return {
    ...catalog,
    features: catalog.environment
      ? catalog.features.filter((item) => item.id !== '@velaros-ai/skill-tool-setup')
      : catalog.features,
    progressById,
    busy: busy || !!activeRequestId,
    activeRequestId,
    installation,
    install: (source: Omit<FeatureInstallRequest, 'requestId'>) => run(() => install(source)),
    importDirectory: () =>
      run(async () => {
        const path = Result.unwrap(await rendererIpc.system.pickDirectory())
        if (path && !unmounted.current) await install({ path })
      }),
    importFile: (file: File) => run(() => install({ path: resolveDroppedFilePath(file) })),
    exportFeature: (selection: FeatureExportSelection) =>
      run(async () => Result.unwrap(await rendererIpc.settings.exportFeature(selection))),
    setEnabled: (id: string, enabled: boolean) =>
      run(() => refreshAfter(rendererIpc.settings.setFeatureEnabled(id, enabled))),
    remove: (id: string) => run(() => refreshAfter(rendererIpc.settings.removeFeature(id))),
    setDownloadPaused: async (requestId: string, paused: boolean): Promise<void> => {
      try {
        Result.unwrap(await rendererIpc.settings.setFeatureDownloadPaused(requestId, paused))
      } catch (error) {
        showError(error)
      }
    },
    cancel: async (): Promise<void> => {
      if (!activeRequestId) return
      try {
        Result.unwrap(await rendererIpc.settings.cancelFeatureInstall(activeRequestId))
      } catch (error) {
        showError(error)
      }
    },
  }
}
