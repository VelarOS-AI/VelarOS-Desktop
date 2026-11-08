/**
 * 聊天页表面：外壳状态、组合器控制组装和会话视图模型。
 *
 *   useChatPageSessionVmSlice
 *   ├─ useChatPageChromeState           → 会话过渡和浏览器浮窗
 *   ├─ useChatPageComposerSurface       → 草稿、队列和提交
 *   └─ useChatConversationViewModel     → 会话状态和滚动
 */

import { useEffect, useMemo } from 'react'

import { isEmpty, toNullable } from '@velaros-ai/velaros/core'

import { shouldPresentBrowserWorkspaceStage } from '@/features/browser/browserWorkspacePresentation'
import { useChatPageChromeState } from '@/features/browser/hooks/useChatPageChromeState'
import { useChatPageComposerSurface } from '@/features/chat/hooks/useChatPageComposerSurface'
import { useChatConversationViewModel } from '@/hooks/chat/conversation/useChatConversationViewModel'
import { resolveEffectiveProviderModelSelection } from '@/utils/model/modelOptions.utils'

import type { UseChatPageChatContextSliceResult } from './useChatPageChatContextSlice'
import type { UseChatPageWorkspaceSliceResult } from './useChatPageWorkspaceSlice'

export interface UseChatPageSessionVmSliceParams {
  chat: UseChatPageChatContextSliceResult
  workspaceBrowser: UseChatPageWorkspaceSliceResult
  onBrowserLayoutActiveChange?: (active: boolean) => void
}

export interface UseChatPageSessionVmSliceResult {
  chrome: ReturnType<typeof useChatPageChromeState>
  composer: ReturnType<typeof useChatPageComposerSurface>
  conversation: ReturnType<typeof useChatConversationViewModel>
}

export function useChatPageSessionVmSlice({
  chat,
  workspaceBrowser,
  onBrowserLayoutActiveChange,
}: UseChatPageSessionVmSliceParams): UseChatPageSessionVmSliceResult {
  const { workspaceOverview } = workspaceBrowser
  const isBrowserLayoutActive = shouldPresentBrowserWorkspaceStage(
    chat.chatRuntime.currentSession.space
  )
  const chrome = useChatPageChromeState({
    isBrowserLayoutActive,
    onBrowserLayoutActiveChange,
  })

  const composer = useChatPageComposerSurface({
    clearPreflightNotice: chat.preflight.clearPreflightNotice,
    config: chat.chatConfig.config,
    currentSession: chat.chatRuntime.currentSession,
    isModelSaving: chat.chatConfig.isSaving,
    isStreaming: chat.chatRuntime.isStreaming,
    locale: chat.i18n.locale,
    messages: chat.chatRuntime.messages,
    placeholder: chat.i18n.t('chat.placeholder'),
    providerRuntimeConfigs: chat.system.providerRuntimeConfigs,
    queuedMessages: chat.chatRuntime.queuedMessages,
    runtime: chat.chatRuntime.runtime,
    sendMessage: chat.chatRuntime.sendMessage,
    startNewChat: chat.chatRuntime.startNewChat,
    setSessionModelSelection: chat.chatRuntime.setSessionModelSelection,
    setSessionGoalMode: chat.chatRuntime.setSessionGoalMode,
    stopStreaming: chat.chatRuntime.stopStreaming,
    validateBeforeSend: chat.preflight.validateBeforeSend,
  })
  const conversationQueuedMessages = useMemo(
    () =>
      !isEmpty(composer.preflightDecisionMessages)
        ? [...chat.chatRuntime.queuedMessages, ...composer.preflightDecisionMessages]
        : chat.chatRuntime.queuedMessages,
    [chat.chatRuntime.queuedMessages, composer.preflightDecisionMessages]
  )
  const { clearBrowserElementSelections } = composer

  useEffect(() => {
    if (isBrowserLayoutActive) return

    clearBrowserElementSelections()
  }, [clearBrowserElementSelections, isBrowserLayoutActive])

  const conversation = useChatConversationViewModel({
    activeProjectRoot: toNullable(workspaceOverview?.activeProjectRoot),
    billingModel: resolveEffectiveProviderModelSelection({
      config: chat.chatConfig.config,
      providerRuntimeConfigs: chat.system.providerRuntimeConfigs,
      selectedProvider: chat.chatRuntime.currentSession.selectedProvider,
      selectedModel: chat.chatRuntime.currentSession.selectedModel,
    }),
    currentSession: chat.chatRuntime.currentSession,
    isStreaming: chat.chatRuntime.isStreaming,
    locale: chat.i18n.locale,
    messages: chat.chatRuntime.messages,
    queuedComposerDrafts: composer.queuedDrafts,
    queuedMessages: conversationQueuedMessages,
    preflightUserActionCardId: toNullable(composer.preflightUserActionCard?.id),
    runningLabel: chat.i18n.t('chat.running'),
    runtime: chat.chatRuntime.runtime,
    projectRoots: workspaceOverview?.projectRoots ?? [],
    hasOlderMessages: chat.chatRuntime.hasOlderMessages,
    isLoadingOlderMessages: chat.chatRuntime.isLoadingOlderMessages,
    onLoadOlderMessages: chat.chatRuntime.loadOlderMessages,
  })

  return { chrome, composer, conversation }
}
