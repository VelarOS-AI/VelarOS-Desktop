/**
 * 聊天页表面：外壳状态、组合器控制组装和会话视图模型。
 *
 *   useChatPageSessionVmSlice
 *   ├─ useChatPageChromeState           → 会话过渡和浏览器浮窗
 *   ├─ useChatPageComposerSurface       → 草稿、队列和提交
 *   └─ useChatConversationViewModel     → 会话状态和滚动
 */

import { useEffect, useMemo } from 'react'

import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  ChatPromptFeatureId,
} from '@velaros/core/types'

import type { ChatInputSkillDetailHandler } from '@components/chat/composer/chatInputTypes'
import { useChatPageChromeState } from '@hooks/chat/browser/useChatPageChromeState'
import { useChatConversationViewModel } from '@hooks/chat/conversation/useChatConversationViewModel'
import { resolveAgentSurfaceComposerCapabilities } from '@/features/agentSurface/models/agentSurfaceComposerCapabilities'
import { useChatPageComposerSurface } from '@/features/chat/hooks/useChatPageComposerSurface'
import { buildChatManualTestPrompts } from '@/features/chat/models/chatManualTestPrompts'

import type { UseChatPageChatContextSliceResult } from './useChatPageChatContextSlice'
import type { UseChatPageWorkspaceBrowserSliceResult } from './useChatPageWorkspaceBrowserSlice'

const EmptyLockedPromptFeatures: ChatPromptFeatureId[] = []

export interface UseChatPageSessionVmSliceParams {
  chat: UseChatPageChatContextSliceResult
  workspaceBrowser: UseChatPageWorkspaceBrowserSliceResult
  onBrowserLayoutActiveChange?: (active: boolean) => void
  browserStartPageActive?: boolean
  onOpenSkillDetail?: ChatInputSkillDetailHandler
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  developerContext?: LooseOptional<AgentDeveloperContext>
  composerPlaceholder?: string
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
  browserStartPageActive = false,
  onOpenSkillDetail,
  agentSurfaceId = null,
  developerContext = null,
  composerPlaceholder,
}: UseChatPageSessionVmSliceParams): UseChatPageSessionVmSliceResult {
  const { browserSurface, workspaceOverview } = workspaceBrowser
  const isBrowserLayoutActive = browserSurface.isBrowserLayoutActive || browserStartPageActive
  // 浏览器是独立工作区，不再作为 prompt feature 锁定；这里恒为空锁定集。
  const lockedPromptFeatures: ChatPromptFeatureId[] = EmptyLockedPromptFeatures

  const chrome = useChatPageChromeState({
    isBrowserLayoutActive,
    onBrowserLayoutActiveChange,
  })

  const composer = useChatPageComposerSurface({
    composerCapabilities: resolveAgentSurfaceComposerCapabilities(agentSurfaceId),
    clearPreflightNotice: chat.preflight.clearPreflightNotice,
    config: chat.chatConfig.config,
    currentSession: chat.chatRuntime.currentSession,
    isModelSaving: chat.chatConfig.isSaving,
    isStreaming: chat.chatRuntime.isStreaming,
    locale: chat.i18n.locale,
    lockedPromptFeatures,
    manualTestPrompts: optionalWhenLazy(chat.rendererPrefs.debugFeaturesEnabled, () =>
      buildChatManualTestPrompts(chat.i18n.t)
    ),
    messages: chat.chatRuntime.messages,
    onOpenSkillDetail,
    placeholder: composerPlaceholder ?? chat.i18n.t('chat.placeholder'),
    providerRuntimeConfigs: chat.system.providerRuntimeConfigs,
    queuedMessages: chat.chatRuntime.queuedMessages,
    runtime: chat.chatRuntime.runtime,
    sendMessage: chat.chatRuntime.sendMessage,
    startNewChat: chat.chatRuntime.startNewChat,
    agentSurfaceId,
    developerContext,
    setSessionModelSelection: chat.chatRuntime.setSessionModelSelection,
    setSessionGoalMode: chat.chatRuntime.setSessionGoalMode,
    setSessionPureChatMode: chat.chatRuntime.setSessionPureChatMode,
    skills: chat.system.skillsEntries,
    stopStreaming: chat.chatRuntime.stopStreaming,
    validateBeforeSend: chat.preflight.validateBeforeSend,
  })
  const conversationQueuedMessages = useMemo(
    () =>
      composer.preflightDecisionMessages.length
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
    activeWorkspaceRoot: toNullable(workspaceOverview?.activeWorkspaceRoot),
    billingModel: {
      provider: chat.chatRuntime.currentSession.selectedProvider ?? chat.chatConfig.config.provider,
      model: chat.chatRuntime.currentSession.selectedModel || chat.chatConfig.config.model,
    },
    currentSession: chat.chatRuntime.currentSession,
    isStreaming: chat.chatRuntime.isStreaming,
    locale: chat.i18n.locale,
    messages: chat.chatRuntime.messages,
    queuedComposerDrafts: composer.queuedDrafts,
    queuedMessages: conversationQueuedMessages,
    preflightUserActionCardId: composer.planModePreflightCard?.id ?? null,
    runningLabel: chat.i18n.t('chat.running'),
    runtime: chat.chatRuntime.runtime,
    trace: chat.chatRuntime.trace,
    workspaceRoots: workspaceOverview?.workspaceRoots ?? [],
    hasOlderMessages: chat.chatRuntime.hasOlderMessages,
    isLoadingOlderMessages: chat.chatRuntime.isLoadingOlderMessages,
    onLoadOlderMessages: chat.chatRuntime.loadOlderMessages,
  })

  return { chrome, composer, conversation }
}
