/**
 * 聊天页表面依赖说明，只列调用关系，自上而下阅读。
 *
 * 本钩子聚合聊天上下文、工作区浏览器、会话视图模型、执行和调试切片。
 * 对外按浏览器、组合器、会话区、会话、执行和调试分组，让页面只做布局拼装。
 */

import { WorkspaceRootSource } from '@velaros/core/constants/workspaceSpaces'
import type { AgentDeveloperContext, AgentSurfaceId, WorkspaceRootEntry } from '@velaros/core/types'

import { type useChat } from '@hooks/chat'
import type { ChatBrowserWorkspaceSurfaceModel } from '@hooks/chat/browser/useChatBrowserWorkspaceSurface'
import { type useChatPageChromeState } from '@hooks/chat/browser/useChatPageChromeState'
import { type useChatConversationViewModel } from '@hooks/chat/conversation/useChatConversationViewModel'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { getActiveProjectWorkspaceRootPath } from '@hooks/workspace/workspaceGitActiveRoot'
import { type useChatPageComposerSurface } from '@/features/chat/hooks/useChatPageComposerSurface'

import { useChatPageChatContextSlice } from './useChatPageChatContextSlice'
import { useChatPageSessionVmSlice } from './useChatPageSessionVmSlice'
import { useChatPageWorkspaceBrowserSlice } from './useChatPageWorkspaceBrowserSlice'

export interface UseChatPageSurfaceResult {
  /** 工作区网页视图、地址和布局标记；与外壳字段配合用于头部和浮窗。 */
  browser: {
    workspace: ChatBrowserWorkspaceSurfaceModel
    chrome: ReturnType<typeof useChatPageChromeState>
  }
  composer: ReturnType<typeof useChatPageComposerSurface>
  conversation: ReturnType<typeof useChatConversationViewModel>
  session: ChatSession
  workspace: {
    activeProjectRootPath: Nullable<string>
    isSystemWorkspaceActive: boolean
    projectRoots: WorkspaceRootEntry[]
    setActiveProjectRootPath: ReturnType<
      typeof useChatPageWorkspaceBrowserSlice
    >['setActiveRoot']
    selectOrCreateProjectWorkspaceContext: ReturnType<
      typeof useChat
    >['selectOrCreateActiveSessionProjectWorkspaceContext']
    selectOrCreateBrowserWorkspaceContext: ReturnType<
      typeof useChat
    >['selectOrCreateActiveSessionBrowserWorkspaceContext']
    setSystemWorkspaceActive: ReturnType<
      typeof useChatPageWorkspaceBrowserSlice
    >['setSystemWorkspaceActive']
    selectOrCreateSystemWorkspaceContext: ReturnType<
      typeof useChat
    >['selectOrCreateActiveSessionSystemWorkspaceContext']
  }
  execution: {
    createSessionBranch: ReturnType<typeof useChat>['sessionBranchActions']['createSessionBranch']
    resolveConfirmation: ReturnType<typeof useChat>['resolveConfirmation']
    rewindToMessage: ReturnType<typeof useChat>['rewindToMessage']
    translateThinkingBlock: ReturnType<typeof useChat>['translateThinkingBlock']
    restoreContextView: ReturnType<typeof useChat>['restoreContextView']
    isWorkspaceMutating: boolean
    dismissStickyDockItem: ReturnType<typeof useChat>['dismissStickyDockItem']
  }
  debug: {
    open: boolean
    onOpenChange?: (open: boolean) => void
  }
}

interface UseChatPageSurfaceParams {
  onOpenSettingsLocation?: (tab: 'system' | 'model' | 'tools', focus: 'provider') => void
  onBrowserLayoutActiveChange?: (active: boolean) => void
  browserStartPageActive?: boolean
  debugOpen?: boolean
  onDebugOpenChange?: (open: boolean) => void
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  developerContext?: LooseOptional<AgentDeveloperContext>
  composerPlaceholder?: string
}

export function useChatPageSurface({
  onOpenSettingsLocation,
  onBrowserLayoutActiveChange,
  browserStartPageActive = false,
  debugOpen = false,
  onDebugOpenChange,
  agentSurfaceId = null,
  developerContext = null,
  composerPlaceholder,
}: UseChatPageSurfaceParams): UseChatPageSurfaceResult {
  const chatContext = useChatPageChatContextSlice({ onOpenSettingsLocation })
  const workspaceBrowser = useChatPageWorkspaceBrowserSlice({
    sessionId: chatContext.chatRuntime.currentSession.id,
    workspaceContextId: chatContext.chatRuntime.currentSession.activeWorkspaceContextId,
    workspaceRefreshKey: chatContext.workspaceRefreshKey,
    selectOrCreateBrowserWorkspaceContext:
      chatContext.chatRuntime.selectOrCreateActiveSessionBrowserWorkspaceContext,
  })
  const sessionVm = useChatPageSessionVmSlice({
    chat: chatContext,
    workspaceBrowser,
    onBrowserLayoutActiveChange,
    browserStartPageActive,
    agentSurfaceId,
    developerContext,
    composerPlaceholder,
  })

  return {
    browser: {
      workspace: workspaceBrowser.browserSurface,
      chrome: sessionVm.chrome,
    },
    composer: sessionVm.composer,
    conversation: sessionVm.conversation,
    session: chatContext.chatRuntime.currentSession,
    workspace: {
      activeProjectRootPath: workspaceBrowser.workspaceOverview
        ? getActiveProjectWorkspaceRootPath(workspaceBrowser.workspaceOverview)
        : null,
      isSystemWorkspaceActive: workspaceBrowser.workspaceOverview
        ? !workspaceBrowser.workspaceOverview.browserSiteContext &&
          !workspaceBrowser.workspaceOverview.workspaceRoots.some((root) => root.active)
        : false,
      projectRoots: workspaceBrowser.workspaceOverview?.workspaceRoots.filter(
        (root) => root.source === WorkspaceRootSource.Project
      ) ?? [],
      setActiveProjectRootPath: workspaceBrowser.setActiveRoot,
      selectOrCreateProjectWorkspaceContext:
        chatContext.chatRuntime.selectOrCreateActiveSessionProjectWorkspaceContext,
      selectOrCreateBrowserWorkspaceContext:
        chatContext.chatRuntime.selectOrCreateActiveSessionBrowserWorkspaceContext,
      setSystemWorkspaceActive: workspaceBrowser.setSystemWorkspaceActive,
      selectOrCreateSystemWorkspaceContext:
        chatContext.chatRuntime.selectOrCreateActiveSessionSystemWorkspaceContext,
    },
    execution: {
      createSessionBranch: chatContext.chatRuntime.sessionBranchActions.createSessionBranch,
      resolveConfirmation: chatContext.chatRuntime.resolveConfirmation,
      rewindToMessage: chatContext.chatRuntime.rewindToMessage,
      translateThinkingBlock: chatContext.chatRuntime.translateThinkingBlock,
      restoreContextView: chatContext.chatRuntime.restoreContextView,
      isWorkspaceMutating: workspaceBrowser.isWorkspaceMutating,
      dismissStickyDockItem: chatContext.chatRuntime.dismissStickyDockItem,
    },
    debug: {
      open: debugOpen,
      onOpenChange: onDebugOpenChange,
    },
  }
}

export { chatPageWorkspaceRefreshKey } from './chatPageWorkspaceRefreshKey'
export type {
  UseChatPageChatContextSliceParams,
  UseChatPageChatContextSliceResult,
} from './useChatPageChatContextSlice'
export type {
  UseChatPagePreflightSliceParams,
  UseChatPagePreflightSliceResult,
} from './useChatPagePreflightSlice'
export type {
  UseChatPageSessionVmSliceParams,
  UseChatPageSessionVmSliceResult,
} from './useChatPageSessionVmSlice'
export type {
  UseChatPageWorkspaceBrowserSliceParams,
  UseChatPageWorkspaceBrowserSliceResult,
} from './useChatPageWorkspaceBrowserSlice'
export { useChatPageWorkspaceBrowserSlice } from './useChatPageWorkspaceBrowserSlice'
