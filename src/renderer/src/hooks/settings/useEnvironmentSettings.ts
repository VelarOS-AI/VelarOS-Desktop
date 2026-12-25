import { useState, useEffect } from 'react'
import { Result } from '@velaros-ai/velaros/core/result'
import { useFeatureCatalog } from '@/features/features/useFeatureCatalog'
import { rendererIpc } from '@/ipc'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'

export function useEnvironmentSettings() {
  const { environment, features, refresh } = useFeatureCatalog()
  const { messageLatest, locale, tLatest } = useStableGlobalMessageTranslate()
  const setup = features.find((item) => item.id === '@velaros-ai/skill-tool-setup')
  const [updating, setUpdating] = useState(false)
  useEffect(() => {
    const check = () => void refresh()
    check()
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [refresh])
  async function setEnvironment(enabled: boolean) {
    if (!setup || updating) return
    setUpdating(true)
    try {
      Result.unwrap(await rendererIpc.settings.setFeatureEnabled(setup.id, enabled))
      await refresh()
    } catch (error) {
      messageLatest.current.error({
        title: tLatest.current('settings.featureOperationFailed'),
        description: translateAppErrorMessage(locale, error),
      })
    } finally {
      setUpdating(false)
    }
  }
  return { setup, environment, updating, setEnvironment }
}
