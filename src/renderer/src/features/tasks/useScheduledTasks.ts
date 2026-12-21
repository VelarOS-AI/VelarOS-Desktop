/** 主进程快照是任务与运行状态的唯一来源，弹窗只保留目标身份。 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ScheduledTaskCommand, ScheduledTaskSnapshot } from '@velaros/ipc'

import { Result } from '@velaros-ai/velaros/core/result'

import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

export type TaskDialog =
  | { kind: 'create' }
  | { kind: 'edit' | 'delete'; id: string }
  | { kind: 'history' | 'workflow'; id: string; runId?: string }

export function useScheduledTasks() {
  const { locale } = useI18n()
  const [snapshot, setSnapshot] = useState<ScheduledTaskSnapshot>()
  const [dialog, setDialog] = useState<Nullable<TaskDialog>>(null)
  const [loadError, setLoadError] = useState<unknown>()
  const [commandError, setCommandError] = useState<unknown>()
  const [pending, setPending] = useState(false)
  const latest = useRef(0)
  const busy = useRef(false)

  const refresh = useCallback(async (): Promise<void> => {
    const request = ++latest.current
    try {
      const data = Result.unwrap(await rendererIpc.scheduledTasks.list())
      if (latest.current !== request) return
      setSnapshot(data)
      setLoadError(undefined)
      setDialog((current) =>
        current && current.kind !== 'create' && !data.tasks.some((task) => task.id === current.id)
          ? null
          : current
      )
    } catch (error) {
      if (latest.current === request) setLoadError(error)
    }
  }, [])

  useEffect(() => {
    const unsubscribe = rendererIpc.scheduledTasks.onChanged(() => void refresh())
    void refresh()
    return () => {
      latest.current++
      unsubscribe()
    }
  }, [refresh])

  const show = (target: Nullable<TaskDialog>): void => {
    if (busy.current) return
    setCommandError(undefined)
    setDialog(target)
  }

  const submit = async (command: ScheduledTaskCommand): Promise<void> => {
    if (busy.current) return
    busy.current = true
    setPending(true)
    setCommandError(undefined)
    try {
      Result.unwrap(await rendererIpc.scheduledTasks.command(command))
      if (command.action === 'save' || command.action === 'delete') setDialog(null)
      else if (command.action === 'run' || command.action === 'trial') {
        setDialog((current) =>
          current && 'id' in current && current.id === command.id
            ? { kind: 'history', id: command.id }
            : current
        )
      }
    } catch (error) {
      setCommandError(error)
    } finally {
      busy.current = false
      setPending(false)
    }
  }
  return {
    snapshot,
    dialog,
    show,
    submit,
    pending,
    refresh,
    loadError: loadError ? translateAppErrorMessage(locale, loadError) : '',
    commandError: commandError ? translateAppErrorMessage(locale, commandError) : '',
  }
}
