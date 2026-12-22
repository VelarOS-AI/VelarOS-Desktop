import { useCallback, useEffect, useRef, useState } from 'react'
import type { DesktopFeature } from '@velaros/ipc'
import { useLatest } from 'ahooks'

import { Result } from '@velaros-ai/velaros/core/result'

import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { rendererIpc } from '@/ipc'

/** 设置页和聊天候选订阅同一个能力库，迟到的列表不会覆盖较新状态。 */
export function useFeatureCatalog(enabled = true) {
  const { locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const localeLatest = useLatest(locale)
  const [features, setFeatures] = useState<readonly DesktopFeature[]>([])
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const revision = useRef(0)
  const mounted = useRef(false)
  const showError = useCallback(
    (error: unknown): void => {
      messageLatest.current.error({
        title: tLatest.current('settings.featureOperationFailed'),
        description: translateAppErrorMessage(localeLatest.current, error),
      })
    },
    [localeLatest, messageLatest, tLatest]
  )
  const refresh = useCallback(async (): Promise<void> => {
    const current = ++revision.current
    try {
      const records = Result.unwrap(await rendererIpc.settings.listFeatures())
      if (mounted.current && current === revision.current) {
        setFeatures(records)
        setFailed(false)
      }
    } catch (error) {
      if (mounted.current && current === revision.current) {
        setFailed(true)
        showError(error)
      }
    } finally {
      if (mounted.current && current === revision.current) setLoading(false)
    }
  }, [showError])
  useEffect(() => {
    if (!enabled) return
    mounted.current = true
    const release = rendererIpc.settings.onFeaturesChanged(() => void refresh())
    void refresh()
    return () => {
      mounted.current = false
      release()
    }
  }, [enabled, refresh])
  return { features, failed, loading: enabled && loading, refresh, showError, mounted }
}
