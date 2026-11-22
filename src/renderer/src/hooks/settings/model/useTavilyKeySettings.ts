import { useEffect, useState } from 'react'

import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

interface TavilyKeySettings {
  value: string
  isConfigured: boolean
  canEdit: boolean
  isSaving: boolean
  isVerified: boolean
  error: Nullable<AppError>
  setValue: (value: string) => void
  save: (value: string) => void
}

/** 跟踪 Tavily 密钥的验证和保存状态，已保存的密钥不进入渲染进程。 */
export function useTavilyKeySettings(): TavilyKeySettings {
  const [configured, setConfigured] = useState<Nullable<boolean>>(null)
  const [value, setValue] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [isVerified, setIsVerified] = useState(false)
  const [error, setError] = useState<Nullable<AppError>>(null)
  const canEdit = configured !== null && !isSaving

  useEffect(() => {
    let active = true
    void rendererIpc.settings
      .getTavilyConfigured()
      .then(Result.unwrap)
      .then((configured) => {
        if (active) setConfigured(configured)
      })
      .catch((error) => {
        if (active) setError(AppError.from(error))
      })
    return () => {
      active = false
    }
  }, [])

  const save = (apiKey: string): void => {
    if (!canEdit) return
    setIsSaving(true)
    setError(null)
    void rendererIpc.settings
      .setTavilyApiKey(apiKey)
      .then(Result.unwrap)
      .then((configured) => {
        setConfigured(configured)
        setIsVerified(configured)
        setValue('')
      })
      .catch((error) => setError(AppError.from(error)))
      .finally(() => setIsSaving(false))
  }

  return {
    value,
    isConfigured: configured === true,
    canEdit,
    isSaving,
    isVerified: isVerified && !value,
    error,
    setValue: (value) => {
      setError(null)
      setValue(value)
    },
    save,
  }
}
