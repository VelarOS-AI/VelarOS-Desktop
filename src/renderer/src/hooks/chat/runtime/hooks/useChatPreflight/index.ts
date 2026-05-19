/**
 * Send-time chat preflight — dependency tree:
 *
 *   useChatPreflight
 *   ├─ useProviderPreflightValidation   (provider key / reachability checks)
 *   ├─ local notice state + bump key      (toast hook consumes key)
 *   └─ effect: clear notice on config/session drift
 */

import { useCallback, useEffect, useState } from 'react'

import { useChatConfig } from '@hooks/chat'
import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import type { UseChatPreflightReturn } from '@hooks/chat/runtime/hooks/useChatPreflight/types'
import { useProviderPreflightValidation } from '@hooks/chat/runtime/hooks/useChatPreflight/useProviderPreflightValidation'
import type { ChatRunStatus } from '@hooks/chat/runtime/models/chatTypes'
import { useMemoizedFn } from '@hooks/generic'

export type { UseChatPreflightReturn } from '@hooks/chat/runtime/hooks/useChatPreflight/types'

export function useChatPreflight(runtimeStatus: ChatRunStatus): UseChatPreflightReturn {
  const { config } = useChatConfig()
  const { currentSession } = useChat()
  const { validateProviderPreflight } = useProviderPreflightValidation()

  const [preflightNotice, setPreflightNotice] = useState<UseChatPreflightReturn['preflightNotice']>()
  const [preflightFocus, setPreflightFocus] = useState<'provider'>('provider')
  const [preflightNoticeKey, setPreflightNoticeKey] = useState(0)

  const clearPreflightNotice = useMemoizedFn((): void => {
    setPreflightNotice(undefined)
  })

  const validateBeforeSend = useCallback(async (): Promise<boolean> => {
    if (runtimeStatus === 'awaiting-input' || runtimeStatus === 'awaiting-confirmation') {
      return true
    }

    const result = await validateProviderPreflight()

    if (!result.notice) {
      return true
    }

    setPreflightNotice(result.notice)
    setPreflightFocus(result.focus)
    setPreflightNoticeKey((value) => value + 1)
    return false
  }, [runtimeStatus, validateProviderPreflight])

  useEffect(() => {
    clearPreflightNotice()
  }, [
    clearPreflightNotice,
    config.apiKey,
    config.baseURL,
    config.model,
    config.provider,
    currentSession.selectedModel,
    currentSession.selectedProvider,
  ])

  return {
    preflightNotice,
    preflightFocus,
    preflightNoticeKey,
    clearPreflightNotice,
    validateBeforeSend,
  }
}
