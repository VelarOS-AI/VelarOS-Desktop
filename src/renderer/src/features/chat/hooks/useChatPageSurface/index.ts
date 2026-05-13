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

import type { ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { useChat } from '@hooks/chat'

import {
  useChatPageComposerSurface,
} from '@/features/chat'
import type { ChatBrowserWorkspaceSurfaceModel } from '@hooks/chat/browser/useChatBrowserWorkspaceSurface'
import { useChatConversationViewModel } from '@hooks/chat/conversation/useChatConversationViewModel'
import { useChatPageChromeState } from '@hooks/chat/browser/useChatPageChromeState'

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
    isWorkspaceMutating: boolean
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
}

export function useChatPageSurface({
  onOpenSettingsLocation,
  onBrowserLayoutActiveChange,
  debugOpen = false,
  onDebugOpenChange,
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
      isWorkspaceMutating: workspaceBrowser.isWorkspaceMutating,
    },
    debug: {
      open: debugOpen,
      onOpenChange: onDebugOpenChange,
    },
  }
}

export type {
  UseChatPageChatContextSliceParams,
  UseChatPageChatContextSliceResult,
} from './useChatPageChatContextSlice'
export type {
  UseChatPageWorkspaceBrowserSliceParams,
  UseChatPageWorkspaceBrowserSliceResult,
} from './useChatPageWorkspaceBrowserSlice'
export type {
  UseChatPageSessionVmSliceParams,
  UseChatPageSessionVmSliceResult,
} from './useChatPageSessionVmSlice'
export type { UseChatPagePreflightBridgeParams } from '../useChatPagePreflightBridge'
export type {
  UseChatPagePreflightSliceParams,
  UseChatPagePreflightSliceResult,
} from './useChatPagePreflightSlice'
export { chatPageWorkspaceRefreshKey } from './chatPageWorkspaceRefreshKey'
