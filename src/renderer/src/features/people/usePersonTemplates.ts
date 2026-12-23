// 人才库的公开与本机目录独立加载，网络故障时本机简历仍可用。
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
  const published = useTemplateCatalog(enabled, rendererIpc.people.listPersonTemplates)
  const imported = useTemplateCatalog(enabled, rendererIpc.people.listImportedPersonTemplates)
  const refresh = useCallback(async (): Promise<void> => {
    await Promise.all([published.refresh(), imported.refresh()])
  }, [published.refresh, imported.refresh])
  const templates =
    published.templates || imported.templates
      ? [...(imported.templates ?? []), ...(published.templates ?? [])]
      : null
  return {
    templates,
    error: imported.error ?? published.error,
    initialLoading:
      enabled &&
      ((published.templates === null && !published.error) ||
        (imported.templates === null && !imported.error)),
    loading: published.loading || imported.loading,
    rememberImported: imported.remember,
    refresh,
  }
}

function useTemplateCatalog(enabled: boolean, load: typeof rendererIpc.people.listPersonTemplates) {
  const [snapshot, setSnapshot] = useState<TemplateSnapshot>({
    templates: null,
    loading: false,
    error: null,
  })
  const currentOwner = useRef<Nullable<{ request: symbol }>>(null)
  const refresh = useCallback(async (): Promise<void> => {
    const owner = currentOwner.current
    if (!owner) return
    const request = Symbol('templates')
    owner.request = request
    setSnapshot((current) => ({ ...current, loading: true, error: null }))
    try {
      const templates = Result.unwrap(await load())
      if (currentOwner.current !== owner || owner.request !== request) return
      setSnapshot({ templates, loading: false, error: null })
    } catch (error) {
      Log.tag('People').caught('读取人才库失败', error)
      if (currentOwner.current !== owner || owner.request !== request) return
      setSnapshot((current) => ({ ...current, loading: false, error: AppError.from(error, 'IPC') }))
    }
  }, [load])

  const remember = useCallback(
    (template: PersonTemplate): void => {
      const owner = currentOwner.current
      if (!owner) return
      owner.request = Symbol('created-template')
      setSnapshot((current) => ({
        templates: [template, ...(current.templates ?? []).filter(({ id }) => id !== template.id)],
        loading: false,
        error: null,
      }))
      void refresh()
    },
    [refresh]
  )

  useEffect(() => {
    currentOwner.current = { request: Symbol('templates-mount') }
    return () => {
      currentOwner.current = null
    }
  }, [])

  useEffect(() => {
    if (enabled) void refresh()
  }, [enabled, refresh])

  return { ...snapshot, refresh, remember }
}
