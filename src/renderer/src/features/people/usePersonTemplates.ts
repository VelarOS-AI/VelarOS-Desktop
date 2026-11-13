// 仅进入人才库后读取服务器简历，按账号隔离回执；成员变化不触发远程请求。
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PersonTemplate } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

interface TemplateSnapshot {
  accountId: Nullable<string>
  templates: Nullable<readonly PersonTemplate[]>
  loading: boolean
  error: Nullable<AppError>
}

export function usePersonTemplates(accountId: Nullable<string>, enabled: boolean) {
  const [snapshot, setSnapshot] = useState<TemplateSnapshot>({
    accountId: null,
    templates: null,
    loading: false,
    error: null,
  })
  const currentOwner = useRef<Nullable<{ request: symbol }>>(null)
  const refresh = useCallback(async (): Promise<void> => {
    const owner = currentOwner.current
    if (!accountId || !owner) return
    const request = Symbol('server-templates')
    owner.request = request
    setSnapshot((current) => ({ ...current, loading: true, error: null }))
    try {
      const templates = Result.unwrap(await rendererIpc.people.listPersonTemplates())
      if (currentOwner.current !== owner || owner.request !== request) return
      setSnapshot({ accountId, templates, loading: false, error: null })
    } catch (error) {
      Log.tag('People').caught('读取服务器人才库失败', error)
      if (currentOwner.current !== owner || owner.request !== request) return
      setSnapshot((current) => ({ ...current, loading: false, error: AppError.from(error, 'IPC') }))
    }
  }, [accountId])

  useEffect(() => {
    const invalidate = (): void => {
      currentOwner.current = null
      setSnapshot({ accountId: null, templates: null, loading: false, error: null })
    }
    if (!accountId) {
      invalidate()
      return
    }
    currentOwner.current = { request: Symbol('template-account') }
    setSnapshot({ accountId, templates: null, loading: false, error: null })
    const unsubscribeAccount = rendererIpc.app.account.onCloudAccountSnapshotChanged((next) => {
      if (next.account.id !== accountId) invalidate()
    })
    const unsubscribeInvalidated =
      rendererIpc.app.account.onCloudAccountSessionInvalidated(invalidate)
    return () => {
      currentOwner.current = null
      unsubscribeAccount()
      unsubscribeInvalidated()
    }
  }, [accountId])

  useEffect(() => {
    if (enabled) void refresh()
  }, [enabled, refresh])

  const current = snapshot.accountId === accountId
  return {
    templates: current ? snapshot.templates : null,
    loading: accountId !== null && (!current || snapshot.loading),
    error: current ? snapshot.error : null,
    refresh,
  }
}
