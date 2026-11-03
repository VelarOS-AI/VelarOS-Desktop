import { useCallback, useEffect, useRef, useState } from 'react'

import { Result } from '@velaros-ai/velaros/core/result'
import type { SkillRecord } from '@velaros-ai/velaros/skills/contracts'

import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { rendererIpc } from '@/ipc'

/** Skill 修改广播直接更新已打开设置页，安装失败保留当前列表和可见错误。 */
export function useSkillCatalog() {
  const { locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [skills, setSkills] = useState<readonly SkillRecord[]>([])
  const [loading, setLoading] = useState(true)
  const revision = useRef(0)
  const mounted = useRef(false)
  const showError = useCallback(
    (error: unknown): void => {
      messageLatest.current.error({
        title: tLatest.current('settings.skillOperationFailed'),
        description: translateAppErrorMessage(locale, error),
      })
    },
    [locale, messageLatest, tLatest]
  )
  const refresh = useCallback(async (): Promise<void> => {
    const current = ++revision.current
    try {
      const records = Result.unwrap(await rendererIpc.settings.listSkills())
      if (mounted.current && current === revision.current) setSkills(records)
    } catch (error) {
      if (mounted.current && current === revision.current) showError(error)
    } finally {
      if (mounted.current && current === revision.current) setLoading(false)
    }
  }, [showError])
  useEffect(() => {
    mounted.current = true
    const release = rendererIpc.settings.onSkillsChanged(() => void refresh())
    void refresh()
    return () => {
      mounted.current = false
      release()
    }
  }, [refresh])
  return { skills, loading, refresh, showError, mounted }
}
