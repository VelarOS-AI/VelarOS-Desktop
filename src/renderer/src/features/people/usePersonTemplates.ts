// 仅进入人才库后读取公开服务器简历；成员变化和账号登录不触发远程请求。
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PersonTemplate } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

interface TemplateSnapshot {
  templates: Nullable<readonly PersonTemplate[]>
  loading: boolean
  error: Nullable<AppError>
}

export function usePersonTemplates(enabled: boolean) {
  const [snapshot, setSnapshot] = useState<TemplateSnapshot>({
    templates: null,
    loading: false,
    error: null,
  })
  const currentOwner = useRef<Nullable<{ request: symbol }>>(null)
  const refresh = useCallback(async (): Promise<void> => {
    const owner = currentOwner.current
    if (!owner) return
    const request = Symbol('server-templates')
    owner.request = request
    setSnapshot((current) => ({ ...current, loading: true, error: null }))
    try {
      const templates = Result.unwrap(await rendererIpc.people.listPersonTemplates())
      if (currentOwner.current !== owner || owner.request !== request) return
      setSnapshot({ templates, loading: false, error: null })
    } catch (error) {
      Log.tag('People').caught('读取服务器人才库失败', error)
      if (currentOwner.current !== owner || owner.request !== request) return
      setSnapshot((current) => ({ ...current, loading: false, error: AppError.from(error, 'IPC') }))
    }
  }, [])

  useEffect(() => {
    currentOwner.current = { request: Symbol('public-templates-mount') }
    return () => {
      currentOwner.current = null
    }
  }, [])

  useEffect(() => {
    if (enabled) void refresh()
  }, [enabled, refresh])

  return { ...snapshot, refresh }
}
