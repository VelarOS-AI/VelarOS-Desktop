import { useCallback, useMemo } from 'react'
import { isFalse, Log, optionalWhen } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import {
  type ConversationActionItem,
  extractChatActionItems,
} from '@velaros-ai/ui/conversation'
import type { ChatMessage } from '@velaros-ai/ui/conversation/contracts'
import type { WorkspaceRootEntry } from '@velaros-ai/workspace/contracts'

import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import {
  formatWorkspacePathForDisplay,
  resolveWorkspacePath,
} from '@utils/workspace/workspacePath.utils'
import { rendererIpc } from '@/ipc'

const log = Log.tag('chat-message-action-view-model')

export interface ChatMessageActionRowViewModel {
  item: ConversationActionItem
  displayTitle: string
  onClick?: (item: ConversationActionItem) => void
  onReveal?: (item: ConversationActionItem) => void
}

interface UseChatMessageActionViewModelOptions {
  activeWorkspaceRoot: Nullable<string>
  message: ChatMessage
  onOpenWorkspacePath?: (path: string) => unknown
  sessionId: string
  workspaceRoots: WorkspaceRootEntry[]
}

export interface UseChatMessageActionViewModelReturn {
  actionItems: ConversationActionItem[]
  actionRows: ChatMessageActionRowViewModel[]
  formatPathForDisplay: (path: string) => string
  hasActionItems: boolean
  openPathInLight: (path: string) => Promise<void>
}

export function useChatMessageActionViewModel({
  activeWorkspaceRoot,
  message,
  onOpenWorkspacePath,
  sessionId,
  workspaceRoots,
}: UseChatMessageActionViewModelOptions): UseChatMessageActionViewModelReturn {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const actionItems = useMemo(() => extractChatActionItems(message), [message.blocks])
  const actionPathCandidates = useMemo(() => {
    const candidates = new Set<string>()
    const addCandidate = (path: LooseOptional<string>): void => {
      if (!path?.trim()) return

      candidates.add(resolveWorkspacePath(path, activeWorkspaceRoot))
    }

    addCandidate(activeWorkspaceRoot)

    for (const item of actionItems) {
      addCandidate(item.openPath)
      addCandidate(item.detail)
    }

    return [...candidates]
  }, [actionItems, activeWorkspaceRoot])
  const resolveMessagePath = useCallback(
    (path: string) => resolveWorkspacePath(path, activeWorkspaceRoot, actionPathCandidates),
    [actionPathCandidates, activeWorkspaceRoot]
  )
  const formatPathForDisplay = useCallback(
    (path: string) => formatWorkspacePathForDisplay(resolveMessagePath(path), workspaceRoots),
    [resolveMessagePath, workspaceRoots]
  )
  const notifyOpenError = useCallback(
    (error: unknown): void => {
      messageLatest.current.open({
        title: tLatest.current('chat.fileChangeOpenErrorTitle'),
        description: AppError.from(error).message,
        tone: 'error',
      })
    },
    [messageLatest, tLatest]
  )
  const openWorkspaceStageOrMessagePath = useCallback(
    async (path: string): Promise<void> => {
      const resolvedPath = resolveMessagePath(path)
      if (onOpenWorkspacePath) {
        const workspacePathHandled = await onOpenWorkspacePath(resolvedPath)
        if (!isFalse(workspacePathHandled)) return
      }

      try {
        Result.unwrap(await rendererIpc.workspace.openPath(sessionId, resolvedPath))
      } catch (error) {
        log.debug('打开消息文件动作失败', { error, path: resolvedPath })
        notifyOpenError(error)
      }
    },
    [notifyOpenError, onOpenWorkspacePath, resolveMessagePath, sessionId]
  )
  // Light 独立文件窗随内嵌 workbench 摘除退场（Light 归 workbench 独立产品）：
  // 契约名保留给 conversation-ui 投影,行为改为「工作区舞台优先,否则按默认打开路径」。
  const openPathInLight = useCallback(
    async (path: string): Promise<void> => {
      const resolvedPath = resolveMessagePath(path)
      if (onOpenWorkspacePath) {
        const workspacePathHandled = await onOpenWorkspacePath(resolvedPath)
        if (!isFalse(workspacePathHandled)) return
      }

      try {
        Result.unwrap(await rendererIpc.workspace.openPath(sessionId, resolvedPath))
      } catch (error) {
        log.debug('打开消息文件失败', { error, path: resolvedPath })
        notifyOpenError(error)
      }
    },
    [notifyOpenError, onOpenWorkspacePath, resolveMessagePath, sessionId]
  )
  const revealMessagePath = useCallback(
    async (path: string): Promise<void> => {
      const resolvedPath = resolveMessagePath(path)
      if (onOpenWorkspacePath) {
        const workspacePathHandled = await onOpenWorkspacePath(resolvedPath)
        if (!isFalse(workspacePathHandled)) return
      }

      try {
        Result.unwrap(await rendererIpc.workspace.revealPath(sessionId, resolvedPath))
      } catch (error) {
        log.debug('定位消息文件失败', { error, path: resolvedPath })
        notifyOpenError(error)
      }
    },
    [notifyOpenError, onOpenWorkspacePath, resolveMessagePath, sessionId]
  )
  const handleOpenAction = useCallback(
    (item: ConversationActionItem): void => {
      if (item.openPath) {
        void openWorkspaceStageOrMessagePath(item.openPath)
      }
    },
    [openWorkspaceStageOrMessagePath]
  )
  const handleRevealAction = useCallback(
    (item: ConversationActionItem): void => {
      if (item.openPath) {
        void revealMessagePath(item.openPath)
      }
    },
    [revealMessagePath]
  )
  const actionRows = useMemo(() => {
    const rows: ChatMessageActionRowViewModel[] = []

    for (const item of actionItems) {
      rows.push({
        item,
        displayTitle: item.openPath
          ? formatPathForDisplay(item.openPath)
          : item.detail
            ? formatPathForDisplay(item.detail)
            : item.title,
        onClick: optionalWhen(item.openPath, handleOpenAction),
        onReveal: optionalWhen(item.openPath, handleRevealAction),
      })
    }

    return rows
  }, [actionItems, formatPathForDisplay, handleOpenAction, handleRevealAction])

  return {
    actionItems,
    actionRows,
    formatPathForDisplay,
    hasActionItems: actionItems.length > 0,
    openPathInLight,
  }
}
