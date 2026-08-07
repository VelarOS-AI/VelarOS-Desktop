/**
 * 发送时聊天预检依赖树：
 *
 *   useChatPreflight
 *   ├─ useProviderPreflightValidation   供应方密钥和可达性检查
 *   ├─ 本地通知状态和递增键
 *   └─ 配置或会话漂移时清理通知的副作用
 */

import { useCallback, useEffect, useState } from 'react'

import { resolveMemberExecutionBinding } from '@shared/chat/folderExecutionBinding'
import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import type { UseChatPreflightReturn } from '@hooks/chat/runtime/hooks/useChatPreflight/types'
import { useProviderPreflightValidation } from '@hooks/chat/runtime/hooks/useChatPreflight/useProviderPreflightValidation'
import { useChatStore } from '@hooks/chat/runtime/models/chatStore'
import type { ChatRunStatus } from '@hooks/chat/runtime/models/chatTypes'
import { useMemoizedFn } from '@hooks/generic'

export type { UseChatPreflightReturn } from '@hooks/chat/runtime/hooks/useChatPreflight/types'

export function useChatPreflight(runtimeStatus: ChatRunStatus): UseChatPreflightReturn {
  const { config } = useChatConfig()
  const { currentSession } = useChat()
  // 「这条会话归外部 agent 执行吗」= **成员级**问题（绑定属于工作区，folder 只是容器）。
  const hasEngineBinding = useChatStore((state) => {
    const folder = state.chat.folders.find((entry) => entry.id === currentSession.folderId)
    return !!folder && !!resolveMemberExecutionBinding(folder, currentSession.id)
  })
  const { validateProviderPreflight } = useProviderPreflightValidation()

  const [preflightNotice, setPreflightNotice] = useState<UseChatPreflightReturn['preflightNotice']>()
  const [preflightFocus, setPreflightFocus] = useState<'provider'>('provider')
  const [preflightNoticeKey, setPreflightNoticeKey] = useState(0)

  const clearPreflightNotice = useMemoizedFn((): void => {
    setPreflightNotice(undefined)
  })

  const validateBeforeSend = useCallback(async (): Promise<boolean> => {
    if (runtimeStatus === 'awaiting-input' || runtimeStatus === 'awaiting-confirmation') return true
    if (hasEngineBinding) return true

    const result = await validateProviderPreflight()

    if (!result.notice) return true

    setPreflightNotice(result.notice)
    setPreflightFocus(result.focus)
    setPreflightNoticeKey((value) => value + 1)
    return false
  }, [hasEngineBinding, runtimeStatus, validateProviderPreflight])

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
