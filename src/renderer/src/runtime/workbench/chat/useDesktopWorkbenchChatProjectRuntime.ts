import { useMemo } from 'react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type {
  WorkbenchChatProjectRuntime,
  WorkbenchChatSessionGroup,
} from '@velaros/workbench/composition'
import { createWorkbenchChatSurfaceScope } from '@velaros/workbench/composition'

import { useChat, useChatSessionList } from '@hooks/chat/runtime/hooks/useChat'
import type { SidebarFolderGroup } from '@hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'

import { resolveWorkbenchBrowserActivationToken } from './desktopWorkbenchChatProjection'

function projectWorkbenchChatSessionGroup(group: SidebarFolderGroup): WorkbenchChatSessionGroup {
  return {
    folderId: group.folderId,
    title: group.folderTitle,
    kind: group.kind,
    surfaceScope: group.surfaceScope,
    archivedAt: group.archivedAt,
    updatedAt: group.updatedAt,
    memberSessionIds: [
      ...group.members.map((member) => member.memberSessionId),
      ...group.archivedMembers.map(({ member }) => member.memberSessionId),
    ],
    activeMemberItemId: group.activeMemberItemId,
    members: group.members.map((member) => ({
      itemId: member.itemId,
      memberSessionId: member.memberSessionId,
      title: member.title,
      workspaceTitle: member.workspaceTitle,
      workspaceRoot: member.workspaceRoot,
      updatedAt: member.updatedAt,
      isEmpty: member.isEmpty,
      isStreaming: member.isStreaming,
    })),
  }
}

export function useDesktopWorkbenchChatProjectRuntime(
  projectRoot: Nullable<string>
): WorkbenchChatProjectRuntime {
  const normalizedProjectRoot = projectRoot?.trim() || null
  const surfaceScope = useMemo(
    () => (normalizedProjectRoot ? createWorkbenchChatSurfaceScope(normalizedProjectRoot) : null),
    [normalizedProjectRoot]
  )
  const chat = useChat({ surfaceScope })
  const sessionList = useChatSessionList({ surfaceScope })
  const groups = useMemo<WorkbenchChatSessionGroup[]>(
    () => sessionList.folderGroups.map(projectWorkbenchChatSessionGroup),
    [sessionList.folderGroups]
  )
  const archiveGroups = useMemo<WorkbenchChatSessionGroup[]>(
    () =>
      [...sessionList.folderGroups, ...sessionList.archivedFolderGroups].map(
        projectWorkbenchChatSessionGroup
      ),
    [sessionList.archivedFolderGroups, sessionList.folderGroups]
  )
  const browserActivationToken = useMemo(
    () => resolveWorkbenchBrowserActivationToken(chat.currentSession.messages),
    [chat.currentSession.messages]
  )

  return {
    projectRoot: normalizedProjectRoot,
    currentSession: chat.currentSession,
    sessions: chat.sessions,
    conversationVersion: chat.conversationVersion,
    browserActivationToken,
    sessionList: {
      activeMemberSessionId: sessionList.activeMemberSessionId,
      activeSessionId: sessionList.activeSessionId,
      deletingSessionId: sessionList.deletingSessionId,
      diskSessionHydrated: sessionList.diskSessionHydrated,
      groups,
      archiveGroups,
    },
    actions: {
      addProjectSession: (folderId, nextProjectRoot) =>
        sessionList.addWorkspaceToFolder(folderId, WorkspaceSpaceKind.Project, {
          projectRef: nextProjectRoot,
          forceNew: true,
        }),
      archiveSession: sessionList.archiveSession,
      selectSession: (folderId, memberSessionId) =>
        sessionList.selectSession(folderId, memberSessionId),
      startProjectChat: (nextProjectRoot) =>
        sessionList.startNewChat({
          projectRef: nextProjectRoot,
          surfaceScope: createWorkbenchChatSurfaceScope(nextProjectRoot),
        }),
    },
  }
}
