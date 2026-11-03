import { useCallback, useState } from 'react'

import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

import { useSkillCatalog } from './useSkillCatalog'

/** 安装与删除修改本机库，会话选择独立保存。 */
export function useSkillSettings() {
  const { skills, loading, refresh, showError, mounted } = useSkillCatalog()
  const [busy, setBusy] = useState(false)
  const [installation, setInstallation] = useState<string>()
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
  return { skills, loading, busy, installation, refresh, install, cancel, remove, pick }
}
