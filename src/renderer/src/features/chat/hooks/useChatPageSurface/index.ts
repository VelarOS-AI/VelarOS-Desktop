/**
 * 聊天页表面依赖说明，只列调用关系，自上而下阅读。
 *
 * 本钩子聚合聊天上下文、工作区浏览器、会话视图模型、执行和调试切片。
 * 对外按浏览器、组合器、会话区、会话、执行和调试分组，让页面只做布局拼装。
 */

import { WorkspaceRootSource, WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  BrowserSiteContext,
  WorkspaceRootEntry,
} from '@velaros/core/types'

import type { ChatInputSkillDetailHandler } from '@components/chat/composer/chatInputTypes'
import { type useChat } from '@hooks/chat'
import { type useChatPageChromeState } from '@hooks/chat/browser/useChatPageChromeState'
import { type useChatConversationViewModel } from '@hooks/chat/conversation/useChatConversationViewModel'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { getActiveProjectWorkspaceRootPath } from '@hooks/workspace/workspaceGitActiveRoot'
import { type useChatPageComposerSurface } from '@/features/chat/hooks/useChatPageComposerSurface'

import { useChatPageChatContextSlice } from './useChatPageChatContextSlice'
import { useChatPageSessionVmSlice } from './useChatPageSessionVmSlice'
import { useChatPageWorkspaceSlice } from './useChatPageWorkspaceSlice'

export interface UseChatPageSurfaceResult {
  /** 工作区网页视图、地址和布局标记；与外壳字段配合用于头部和浮窗。 */
  browser: {
    context: Nullable<BrowserSiteContext>
    chrome: ReturnType<typeof useChatPageChromeState>
    enterBrowserSite: ReturnType<typeof useChatPageWorkspaceSlice>['enterBrowserSite']
    leaveBrowserSite: ReturnType<typeof useChatPageWorkspaceSlice>['leaveBrowserSite']
    persistedWorkspace: ReturnType<typeof useChatPageWorkspaceSlice>['persistedWorkspace']
  }
  composer: ReturnType<typeof useChatPageComposerSurface>
  conversation: ReturnType<typeof useChatConversationViewModel>
  session: ChatSession
  workspace: {
    activeProjectRootPath: Nullable<string>
    isSystemWorkspaceActive: boolean
    projectRoots: WorkspaceRootEntry[]
    setActiveProjectRootPath: ReturnType<typeof useChatPageWorkspaceSlice>['setActiveRoot']
    selectOrCreateProjectWorkspaceContext: ReturnType<
      typeof useChat
    >['selectOrCreateActiveSessionProjectWorkspaceContext']
    selectOrCreateBrowserWorkspaceContext: ReturnType<
      typeof useChat
    >['selectOrCreateActiveSessionBrowserWorkspaceContext']
    setSystemWorkspaceActive: ReturnType<
      typeof useChatPageWorkspaceSlice
    >['setSystemWorkspaceActive']
    clearActiveSessionSelection: ReturnType<typeof useChat>['clearActiveSessionSelection']
    selectOrCreateSystemWorkspaceContext: ReturnType<
      typeof useChat
    >['selectOrCreateActiveSessionSystemWorkspaceContext']
  }
  execution: {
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
  onOpenSkillDetail?: ChatInputSkillDetailHandler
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
  onOpenSkillDetail,
}: UseChatPageSurfaceParams): UseChatPageSurfaceResult {
  const chatContext = useChatPageChatContextSlice({ onOpenSettingsLocation })
  // PERF GUARD: 默认 Chat 路由只能用轻量 workspace slice。不要换回
  // useChatPageWorkspaceBrowserSlice；后者会让普通 project/system 会话也实例化
  // useBrowserPageStage，并把整条 browser actions 模块图拉进右侧首屏。
  const workspaceBrowser = useChatPageWorkspaceSlice({
    sessionId: chatContext.chatRuntime.currentSession.id,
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
    onOpenSkillDetail,
  })

  return {
    browser: {
      context: toNullable(workspaceBrowser.workspaceOverview?.browserSiteContext),
      chrome: sessionVm.chrome,
      enterBrowserSite: workspaceBrowser.enterBrowserSite,
      leaveBrowserSite: workspaceBrowser.leaveBrowserSite,
      persistedWorkspace: workspaceBrowser.persistedWorkspace,
    },
    composer: sessionVm.composer,
    conversation: sessionVm.conversation,
    session: chatContext.chatRuntime.currentSession,
    workspace: {
      activeProjectRootPath: workspaceBrowser.workspaceOverview
        ? getActiveProjectWorkspaceRootPath(workspaceBrowser.workspaceOverview)
        : null,
      // 系统工作区的唯一真值是 active context 的 space，而非后端 overview 的「无 root」推断。
      isSystemWorkspaceActive:
        chatContext.chatRuntime.currentSession.space === WorkspaceSpaceKind.System,
      projectRoots:
        workspaceBrowser.workspaceOverview?.workspaceRoots.filter(
          (root) => root.source === WorkspaceRootSource.Project
        ) ?? [],
      setActiveProjectRootPath: workspaceBrowser.setActiveRoot,
      selectOrCreateProjectWorkspaceContext:
        chatContext.chatRuntime.selectOrCreateActiveSessionProjectWorkspaceContext,
      selectOrCreateBrowserWorkspaceContext:
        chatContext.chatRuntime.selectOrCreateActiveSessionBrowserWorkspaceContext,
      setSystemWorkspaceActive: workspaceBrowser.setSystemWorkspaceActive,
      clearActiveSessionSelection: chatContext.chatRuntime.clearActiveSessionSelection,
      selectOrCreateSystemWorkspaceContext:
        chatContext.chatRuntime.selectOrCreateActiveSessionSystemWorkspaceContext,
    },
    execution: {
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
export type {
  UseChatPageWorkspaceSliceParams,
  UseChatPageWorkspaceSliceResult,
} from './useChatPageWorkspaceSlice'
export { useChatPageWorkspaceSlice } from './useChatPageWorkspaceSlice'
