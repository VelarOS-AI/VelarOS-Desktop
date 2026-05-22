/**
 * Chat page surface — dependency tree (calls only; read top-down):
 *
 *   useChatPageSurface
 *   ├─ useChatPageChatContextSlice      → i18n / prefs / `useChat` pick / `useChatPagePreflightSlice` / config / refresh key
 *   ├─ useChatPageWorkspaceBrowserSlice → `useSessionWorkspace` + `useChatBrowserWorkspaceSurface`
 *   ├─ useChatPageSessionVmSlice        → chrome + composer + conversation VM
 *   └─ execution + debug passthrough from slices / params
 *
 * Exported shape is grouped (browser/composer/conversation/session/execution/debug) so ChatPage stays a thin layout.
 *
 * 中文：聚合聊天页所需切片；对外分组字段让 `ChatPage` 只做布局拼装。
 */

import type { AgentDeveloperContext, AgentSurfaceId } from '@shared/types'
import { type useChat } from '@hooks/chat'
import type { ChatBrowserWorkspaceSurfaceModel } from '@hooks/chat/browser/useChatBrowserWorkspaceSurface'
import { type useChatPageChromeState } from '@hooks/chat/browser/useChatPageChromeState'
import { type useChatConversationViewModel } from '@hooks/chat/conversation/useChatConversationViewModel'
import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { type useChatPageComposerSurface } from '@/features/chat/hooks/useChatPageComposerSurface'

import { useChatPageChatContextSlice } from './useChatPageChatContextSlice'
import { useChatPageSessionVmSlice } from './useChatPageSessionVmSlice'
import { useChatPageWorkspaceBrowserSlice } from './useChatPageWorkspaceBrowserSlice'

export interface UseChatPageSurfaceResult {
  /** Workspace webview + URLs + layout flag; pair with `chrome` for header/popout. */
  browser: {
    workspace: ChatBrowserWorkspaceSurfaceModel
    chrome: ReturnType<typeof useChatPageChromeState>
  }
  composer: ReturnType<typeof useChatPageComposerSurface>
  conversation: ReturnType<typeof useChatConversationViewModel>
  session: ChatSession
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
  debugOpen?: boolean
  onDebugOpenChange?: (open: boolean) => void
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  developerContext?: LooseOptional<AgentDeveloperContext>
  composerPlaceholder?: string
}

export function useChatPageSurface({
  onOpenSettingsLocation,
  onBrowserLayoutActiveChange,
  debugOpen = false,
  onDebugOpenChange,
  agentSurfaceId = null,
  developerContext = null,
  composerPlaceholder,
}: UseChatPageSurfaceParams): UseChatPageSurfaceResult {
  const chatContext = useChatPageChatContextSlice({ onOpenSettingsLocation })
  const workspaceBrowser = useChatPageWorkspaceBrowserSlice({
    sessionId: chatContext.chatRuntime.currentSession.id,
    workspaceRefreshKey: chatContext.workspaceRefreshKey,
  })
  const sessionVm = useChatPageSessionVmSlice({
    chat: chatContext,
    workspaceBrowser,
    onBrowserLayoutActiveChange,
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

export type { UseChatPagePreflightBridgeParams } from '../useChatPagePreflightBridge'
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
