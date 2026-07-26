import { useMemo } from 'react'
import { isEmpty, toNullable } from '@velaros-ai/core'
import type { AgentDeveloperContext, AgentSurfaceId } from '@velaros-ai/core/types'
import type { WorkspaceRootEntry } from '@velaros-ai/workspace/contracts'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { type useChat } from '@hooks/chat'
import { useChatConversationViewModel } from '@hooks/chat/conversation/useChatConversationViewModel'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { FullChatComposerCapabilities } from '@/features/chat/hooks/useChatPageComposerSurface/buildChatPageComposerControl'

import { useAgentSurfaceComposer } from './useAgentSurfaceComposer'
import {
  useAgentSurfaceRuntimeContext,
  type UseAgentSurfaceRuntimeContextResult,
} from './useAgentSurfaceRuntimeContext'

const EmptyWorkspaceRoots: WorkspaceRootEntry[] = []

interface AgentSurfaceConversationWorkspace {
  activeWorkspaceRoot?: LooseOptional<string>
  workspaceRoots?: WorkspaceRootEntry[]
}

export interface UseAgentSurfaceSessionParams {
  agentSurfaceId: AgentSurfaceId
  developerContext?: LooseOptional<AgentDeveloperContext>
  composerPlaceholder?: string
  composerWorkspaceSpace?: WorkspaceSpaceKind
  conversationWorkspace?: AgentSurfaceConversationWorkspace
  onOpenSettingsLocation?: (tab: 'system' | 'model' | 'tools', focus: 'provider') => void
}

export interface UseAgentSurfaceSessionResult {
  composer: ReturnType<typeof useAgentSurfaceComposer>
  conversation: ReturnType<typeof useChatConversationViewModel>
  session: ChatSession
  execution: {
    resolveConfirmation: ReturnType<typeof useChat>['resolveConfirmation']
    rewindToMessage: ReturnType<typeof useChat>['rewindToMessage']
    translateThinkingBlock: ReturnType<typeof useChat>['translateThinkingBlock']
    restoreContextView: ReturnType<typeof useChat>['restoreContextView']
    dismissStickyDockItem: ReturnType<typeof useChat>['dismissStickyDockItem']
  }
}

interface UseAgentSurfaceSessionFromRuntimeContextParams {
  runtimeContext: UseAgentSurfaceRuntimeContextResult
  agentSurfaceId: AgentSurfaceId
  developerContext?: LooseOptional<AgentDeveloperContext>
  composerPlaceholder?: string
  composerWorkspaceSpace?: WorkspaceSpaceKind
  conversationWorkspace?: AgentSurfaceConversationWorkspace
}

export function useAgentSurfaceSessionFromRuntimeContext({
  runtimeContext: chat,
  agentSurfaceId,
  developerContext = null,
  composerPlaceholder,
  composerWorkspaceSpace,
  conversationWorkspace,
}: UseAgentSurfaceSessionFromRuntimeContextParams): UseAgentSurfaceSessionResult {
  const composer = useAgentSurfaceComposer({
    composerCapabilities: FullChatComposerCapabilities,
    composerWorkspaceSpace,
    clearPreflightNotice: chat.preflight.clearPreflightNotice,
    config: chat.chatConfig.config,
    currentSession: chat.chatRuntime.currentSession,
    isModelSaving: chat.chatConfig.isSaving,
    isStreaming: chat.chatRuntime.isStreaming,
    locale: chat.i18n.locale,
    messages: chat.chatRuntime.messages,
    placeholder: composerPlaceholder ?? chat.i18n.t('chat.placeholder'),
    providerRuntimeConfigs: chat.system.providerRuntimeConfigs,
    queuedMessages: chat.chatRuntime.queuedMessages,
    runtime: chat.chatRuntime.runtime,
    sendMessage: chat.chatRuntime.sendMessage,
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
      !isEmpty(composer.preflightDecisionMessages)
        ? [...chat.chatRuntime.queuedMessages, ...composer.preflightDecisionMessages]
        : chat.chatRuntime.queuedMessages,
    [chat.chatRuntime.queuedMessages, composer.preflightDecisionMessages]
  )

  const conversation = useChatConversationViewModel({
    activeWorkspaceRoot: toNullable(conversationWorkspace?.activeWorkspaceRoot),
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
    preflightUserActionCardId: toNullable(composer.planModePreflightCard?.id),
    runningLabel: chat.i18n.t('chat.running'),
    runtime: chat.chatRuntime.runtime,
    trace: chat.chatRuntime.trace,
    workspaceRoots: conversationWorkspace?.workspaceRoots ?? EmptyWorkspaceRoots,
    hasOlderMessages: chat.chatRuntime.hasOlderMessages,
    isLoadingOlderMessages: chat.chatRuntime.isLoadingOlderMessages,
    onLoadOlderMessages: chat.chatRuntime.loadOlderMessages,
  })

  return {
    composer,
    conversation,
    session: chat.chatRuntime.currentSession,
    execution: {
      resolveConfirmation: chat.chatRuntime.resolveConfirmation,
      rewindToMessage: chat.chatRuntime.rewindToMessage,
      translateThinkingBlock: chat.chatRuntime.translateThinkingBlock,
      restoreContextView: chat.chatRuntime.restoreContextView,
      dismissStickyDockItem: chat.chatRuntime.dismissStickyDockItem,
    },
  }
}

export function useAgentSurfaceSession({
  agentSurfaceId,
  developerContext = null,
  composerPlaceholder,
  composerWorkspaceSpace,
  conversationWorkspace,
  onOpenSettingsLocation,
}: UseAgentSurfaceSessionParams): UseAgentSurfaceSessionResult {
  const runtimeContext = useAgentSurfaceRuntimeContext({ onOpenSettingsLocation })

  return useAgentSurfaceSessionFromRuntimeContext({
    runtimeContext,
    agentSurfaceId,
    developerContext,
    composerPlaceholder,
    composerWorkspaceSpace,
    conversationWorkspace,
  })
}
