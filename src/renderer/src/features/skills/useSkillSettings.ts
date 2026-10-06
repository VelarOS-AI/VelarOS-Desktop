import { useCallback, useEffect, useRef, useState } from 'react'

import { Result } from '@velaros-ai/core/result'
import type { SkillRecord } from '@velaros-ai/velaros/skills/contracts'

import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n'
import { rendererIpc } from '@/ipc'

/** Skill 修改广播直接更新已打开设置页，安装失败保留当前列表和可见错误。 */
export function useSkillSettings() {
  const { locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [skills, setSkills] = useState<readonly SkillRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [installation, setInstallation] = useState<string>()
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
  const mutate = useCallback(
    async (operation: () => Promise<unknown>): Promise<boolean> => {
      setBusy(true)
      try {
        await operation()
        await refresh()
        return true
      } catch (error) {
        showError(error)
        return false
      } finally {
        if (mounted.current) setBusy(false)
      }
    },
    [refresh, showError]
  )
  const install = useCallback(
    async (directory: string, allowDependencyScripts: boolean): Promise<boolean> => {
      const requestId = crypto.randomUUID()
      setInstallation(requestId)
      try {
        return await mutate(async () =>
          Result.unwrap(
            await rendererIpc.settings.installSkill({
              directory,
              requestId,
              allowDependencyScripts,
            })
          )
        )
      } finally {
        if (mounted.current) setInstallation(undefined)
      }
    },
    [mutate]
  )
  const cancel = useCallback(async (): Promise<void> => {
    if (!installation) return
    try {
      Result.unwrap(await rendererIpc.settings.cancelSkillInstall(installation))
    } catch (error) {
      showError(error)
    }
  }, [installation, showError])
  const configure = useCallback(
    (skill: SkillRecord, enabled: boolean, grants: readonly string[]): Promise<boolean> =>
      mutate(async () =>
        Result.unwrap(
          await rendererIpc.settings.configureSkill({ name: skill.manifest.name, enabled, grants })
        )
      ),
    [mutate]
  )
  const remove = useCallback(
    (name: string): Promise<boolean> =>
      mutate(async () => Result.unwrap(await rendererIpc.settings.removeSkill(name))),
    [mutate]
  )
  const pick = useCallback(async (): Promise<Nullable<string>> => {
    try {
      return Result.unwrap(await rendererIpc.system.pickDirectory())
    } catch (error) {
      showError(error)
      return null
    }
  }, [showError])
  return { skills, loading, busy, installation, refresh, install, cancel, configure, remove, pick }
}
