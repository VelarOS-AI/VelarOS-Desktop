import { useCallback, useMemo } from 'react'
import type { ProjectRootEntry } from '@velaros/ipc'

import { type ConversationActionItem, extractChatActionItems } from '@velaros-ai/ui/conversation'
import type { ChatMessage } from '@velaros-ai/ui/conversation/contracts'
import { isFalse, Log, optionalWhen } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { rendererIpc } from '@/ipc'
import {
  formatWorkspacePathForDisplay,
  resolveWorkspacePath,
} from '@/utils/workspace/workspacePath.utils'

const log = Log.tag('chat-message-action-view-model')

interface ChatMessageActionRowViewModel {
  item: ConversationActionItem
  displayTitle: string
  onClick?: (item: ConversationActionItem) => void
  onReveal?: (item: ConversationActionItem) => void
}

interface UseChatMessageActionViewModelOptions {
  activeProjectRoot: Nullable<string>
  message: ChatMessage
  onOpenProjectPath?: (path: string) => unknown
  sessionId: string
  projectRoots: ProjectRootEntry[]
}

interface UseChatMessageActionViewModelReturn {
  actionItems: ConversationActionItem[]
  actionRows: ChatMessageActionRowViewModel[]
  formatPathForDisplay: (path: string) => string
  hasActionItems: boolean
  openPathInLight: (path: string) => Promise<void>
}

export function useChatMessageActionViewModel({
  activeProjectRoot,
  message,
  onOpenProjectPath,
  sessionId,
  projectRoots,
}: UseChatMessageActionViewModelOptions): UseChatMessageActionViewModelReturn {
  const { locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const actionItems = useMemo(() => extractChatActionItems(message), [message])
  const actionPathCandidates = useMemo(() => {
    const candidates = new Set<string>()
    const addCandidate = (path: LooseOptional<string>): void => {
      if (!path?.trim()) return

      candidates.add(resolveWorkspacePath(path, activeProjectRoot))
    }

    addCandidate(activeProjectRoot)

    for (const item of actionItems) {
      addCandidate(item.openPath)
      addCandidate(item.detail)
    }

    return [...candidates]
  }, [actionItems, activeProjectRoot])
  const resolveMessagePath = useCallback(
    (path: string) => resolveWorkspacePath(path, activeProjectRoot, actionPathCandidates),
    [actionPathCandidates, activeProjectRoot]
  )
  const formatPathForDisplay = useCallback(
    (path: string) => formatWorkspacePathForDisplay(resolveMessagePath(path), projectRoots),
    [resolveMessagePath, projectRoots]
  )
  const notifyOpenError = useCallback(
    (error: unknown): void => {
      messageLatest.current.open({
        title: tLatest.current('chat.fileChangeOpenErrorTitle'),
        description: translateAppErrorMessage(locale, error),
        tone: 'error',
      })
    },
    [locale, messageLatest, tLatest]
  )
  const openWorkspaceStageOrMessagePath = useCallback(
    async (path: string): Promise<void> => {
      const resolvedPath = resolveMessagePath(path)
      if (onOpenProjectPath) {
        const workspacePathHandled = await onOpenProjectPath(resolvedPath)
        if (!isFalse(workspacePathHandled)) return
      }

      try {
        Result.unwrap(await rendererIpc.system.openPath(sessionId, resolvedPath))
      } catch (error) {
        log.debug('打开消息文件动作失败', { error, path: resolvedPath })
        notifyOpenError(error)
      }
    },
    [notifyOpenError, onOpenProjectPath, resolveMessagePath, sessionId]
  )
  // Light 独立文件窗随内嵌 workbench 摘除退场（Light 归 workbench 独立产品）：
  // 契约名保留给 conversation-ui 投影；有工作区舞台时只在舞台打开，无舞台宿主才走默认应用。
  const openPathInLight = useCallback(
    async (path: string): Promise<void> => {
      const resolvedPath = resolveMessagePath(path)
      try {
        // 消息正文里的文件链接是工作区导航。宿主提供侧栏打开能力时，无论目标能否
        // 在当前工作区解析，都不能再降级给系统默认应用或浏览器。
        if (onOpenProjectPath) {
          const opened = await onOpenProjectPath(resolvedPath)
          if (isFalse(opened))
            throw new AppError('UNAVAILABLE', tLatest.current('chat.fileLinkUnavailable'))
          return
        }

        Result.unwrap(await rendererIpc.system.openPath(sessionId, resolvedPath))
      } catch (error) {
        log.debug('打开消息文件失败', { error, path: resolvedPath })
        notifyOpenError(error)
      }
    },
    [notifyOpenError, onOpenProjectPath, resolveMessagePath, sessionId, tLatest]
  )
  const revealMessagePath = useCallback(
    async (path: string): Promise<void> => {
      const resolvedPath = resolveMessagePath(path)
      if (onOpenProjectPath) {
        const workspacePathHandled = await onOpenProjectPath(resolvedPath)
        if (!isFalse(workspacePathHandled)) return
      }

      try {
        Result.unwrap(await rendererIpc.system.revealPath(sessionId, resolvedPath))
      } catch (error) {
        log.debug('定位消息文件失败', { error, path: resolvedPath })
        notifyOpenError(error)
      }
    },
    [notifyOpenError, onOpenProjectPath, resolveMessagePath, sessionId]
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
