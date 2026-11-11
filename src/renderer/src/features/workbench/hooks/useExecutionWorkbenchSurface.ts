// 工作台私有的执行聚合；Manual 和 Team 页面复用同一 ExecutionWorkbench 组件。
import type { ProjectRootEntry } from '@velaros/ipc'

import type { BrowserSiteContext } from '@velaros-ai/capabilities/browser/contracts'
import { toNullable } from '@velaros-ai/velaros/core'

import { isUnboundSpace } from '@/components/business/workspace/workspaceSpaceDescriptors'
import { useAgentSurfaceRuntimeContext } from '@/features/agentSurface/hooks/useAgentSurfaceRuntimeContext'
import { useAgentSurfaceWorkspace } from '@/features/agentSurface/hooks/useAgentSurfaceWorkspace'
import type { useChatPageComposerSurface } from '@/features/chat/hooks/useChatPageComposerSurface'
import { getActiveProjectWorkspaceRootPath } from '@/features/project/activeProjectRoot'
import type { useChatConversationViewModel } from '@/hooks/chat/conversation/useChatConversationViewModel'
import type { useChat } from '@/hooks/chat/runtime/hooks/useChat/index'
import type { ChatSession } from '@/hooks/chat/runtime/models/chatTypes'

import { useExecutionWorkbenchSession } from './useExecutionWorkbenchSession'

interface ExecutionWorkbenchSurface {
  browser: {
    context: Nullable<BrowserSiteContext>
    enterBrowserSite: ReturnType<typeof useAgentSurfaceWorkspace>['enterBrowserSite']
    leaveBrowserSite: ReturnType<typeof useAgentSurfaceWorkspace>['leaveBrowserSite']
    persistedWorkspace: ReturnType<typeof useAgentSurfaceWorkspace>['persistedWorkspace']
  }
  composer: ReturnType<typeof useChatPageComposerSurface>
  conversation: ReturnType<typeof useChatConversationViewModel>
  session: ChatSession
  workspace: {
    activeProjectRootPath: Nullable<string>
    isSystemWorkspaceActive: boolean
    projectRoots: ProjectRootEntry[]
    selectOrCreateProjectWorkspaceContext: ReturnType<
      typeof useChat
    >['selectOrCreateActiveSessionProjectWorkspaceContext']
    addWorkspaceToFolder: ReturnType<typeof useChat>['addWorkspaceToFolder']
    selectBrowser: ReturnType<typeof useChat>['selectOrCreateActiveSessionBrowserWorkspaceContext']
  }
  execution: {
    answerInteraction: ReturnType<typeof useChat>['answerInteraction']
    translateThinkingBlock: ReturnType<typeof useChat>['translateThinkingBlock']
    isWorkspaceMutating: boolean
  }
  debug: {
    open: boolean
    onOpenChange?: (open: boolean) => void
  }
}

interface ExecutionWorkbenchSurfaceOptions {
  onOpenSettingsLocation?: (tab: 'model', focus: 'provider') => void
  debugOpen?: boolean
  onDebugOpenChange?: (open: boolean) => void
}

export function useExecutionWorkbenchSurface({
  onOpenSettingsLocation,
  debugOpen = false,
  onDebugOpenChange,
}: ExecutionWorkbenchSurfaceOptions): ExecutionWorkbenchSurface {
  const chat = useAgentSurfaceRuntimeContext({ onOpenSettingsLocation })
  // 普通工作台只读资源元数据；浏览器舞台由打开的资源模块按需装配。
  const workspace = useAgentSurfaceWorkspace({
    sessionId: chat.chatRuntime.currentSession.id,
    workspaceRefreshKey: chat.workspaceRefreshKey,
  })
  const { composer, conversation } = useExecutionWorkbenchSession({
    chat,
    workspaceBrowser: workspace,
  })

  return {
    browser: {
      context: toNullable(workspace.workspaceOverview?.browserSiteContext),
      enterBrowserSite: workspace.enterBrowserSite,
      leaveBrowserSite: workspace.leaveBrowserSite,
      persistedWorkspace: workspace.persistedWorkspace,
    },
    composer,
    conversation,
    session: chat.chatRuntime.currentSession,
    workspace: {
      activeProjectRootPath: workspace.workspaceOverview
        ? getActiveProjectWorkspaceRootPath(workspace.workspaceOverview)
        : null,
      isSystemWorkspaceActive: isUnboundSpace(chat.chatRuntime.currentSession.space),
      projectRoots: workspace.workspaceOverview?.projectRoots ?? [],
      selectOrCreateProjectWorkspaceContext:
        chat.chatRuntime.selectOrCreateActiveSessionProjectWorkspaceContext,
      addWorkspaceToFolder: chat.chatRuntime.addWorkspaceToFolder,
      selectBrowser: chat.chatRuntime.selectOrCreateActiveSessionBrowserWorkspaceContext,
    },
    execution: {
      answerInteraction: chat.chatRuntime.answerInteraction,
      translateThinkingBlock: chat.chatRuntime.translateThinkingBlock,
      isWorkspaceMutating: workspace.isWorkspaceMutating,
    },
    debug: { open: debugOpen, onOpenChange: onDebugOpenChange },
  }
}
