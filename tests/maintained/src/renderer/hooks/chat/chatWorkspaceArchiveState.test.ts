import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import type { ChatState } from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/runtime/models/chatTypes'
import { toSidebarFolderGroups } from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import { serializeFolderRegistry } from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/state/session/chatSessionDiskIO'
import {
  createFolder,
  createSession,
} from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  archiveFolderMemberInChatState,
  archiveFolderInChatState,
  deleteFolderMemberFromChatState,
  restoreFoldersFromRegistry,
  unarchiveFolderMemberInChatState,
  unarchiveFolderInChatState,
} from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/state/session/chatSessionPersistence'

function createTwoWorkspaceState(): ChatState {
  const system = createSession({
    id: 'system-workspace',
    folderId: 'folder-1',
    space: WorkspaceSpaceKind.System,
    title: 'System',
    createdAt: 10,
  })
  const project = createSession({
    id: 'project-workspace',
    folderId: 'folder-1',
    space: WorkspaceSpaceKind.Project,
    projectRef: '/tmp/project',
    title: 'Project',
    createdAt: 20,
  })
  const folder = {
    ...createFolder({ id: 'folder-1', createdAt: 10 }),
    memberSessionIds: [system.id, project.id],
    activeMemberSessionId: system.id,
  }
  return {
    folders: [folder],
    sessions: [system, project],
    activeFolderId: folder.id,
  }
}

void describe('workspace-level archive state', () => {
  void test('archives only the selected workspace and falls back to a visible sibling', () => {
    const archived = archiveFolderMemberInChatState(
      createTwoWorkspaceState(),
      'system-workspace',
      100
    )
    const folder = archived.folders[0]

    assert.equal(archived.sessions.length, 2)
    assert.deepEqual(folder.archivedMembers, [
      { memberSessionId: 'system-workspace', archivedAt: 100 },
    ])
    assert.deepEqual(serializeFolderRegistry(archived).folders[0].archivedMembers, [
      { memberSessionId: 'system-workspace', archivedAt: 100 },
    ])
    assert.equal(folder.activeMemberSessionId, 'project-workspace')

    const group = toSidebarFolderGroups(archived.sessions, archived.folders)[0]
    assert.deepEqual(
      group.members.map((member) => member.memberSessionId),
      ['project-workspace']
    )
    assert.deepEqual(
      group.archivedMembers.map((entry) => entry.member.memberSessionId),
      ['system-workspace']
    )
  })

  void test('restores a workspace without taking focus from a visible sibling', () => {
    const archived = archiveFolderMemberInChatState(
      createTwoWorkspaceState(),
      'system-workspace',
      100
    )
    const restored = unarchiveFolderMemberInChatState(archived, 'system-workspace')

    assert.deepEqual(restored.folders[0].archivedMembers, [])
    assert.equal(restored.folders[0].activeMemberSessionId, 'project-workspace')
  })

  void test('keeps member-level archive state when its folder is archived and restored', () => {
    const memberArchived = archiveFolderMemberInChatState(
      createTwoWorkspaceState(),
      'system-workspace',
      100
    )
    const folderArchived = archiveFolderInChatState(memberArchived, 'folder-1', 110)
    const folderRestored = unarchiveFolderInChatState(folderArchived, 'folder-1')

    assert.deepEqual(folderRestored.folders[0].archivedMembers, [
      { memberSessionId: 'system-workspace', archivedAt: 100 },
    ])
    assert.deepEqual(
      toSidebarFolderGroups(folderRestored.sessions, folderRestored.folders)[0].members.map(
        (member) => member.memberSessionId
      ),
      ['project-workspace']
    )
  })

  // 两轴正交的核心回归：成员级恢复**永不**改写 folder 级归档态。上一版在这里把
  // `archivedAt` 清空并把其余成员逐个补写成独立归档——一次不可逆的语义降解，此后再没有
  // 任何操作能把这条对话作为整体恢复。
  void test('restoring a member never touches the folder archive axis', () => {
    const folderArchived = archiveFolderInChatState(createTwoWorkspaceState(), 'folder-1', 110)
    const restored = unarchiveFolderMemberInChatState(folderArchived, 'system-workspace')

    assert.equal(restored, folderArchived)
    assert.equal(restored.folders[0].archivedAt, 110)
    assert.deepEqual(restored.folders[0].archivedMembers, [])
  })

  void test('folder restore stays whole after a member-level round trip inside it', () => {
    const folderArchived = archiveFolderInChatState(createTwoWorkspaceState(), 'folder-1', 110)
    // 归档 folder 内单独归档一个成员是合法组合（正交），且不影响 folder 级恢复的完整性。
    const memberArchived = archiveFolderMemberInChatState(
      folderArchived,
      'system-workspace',
      120
    )
    assert.equal(memberArchived.folders[0].archivedAt, 110)
    assert.deepEqual(memberArchived.folders[0].archivedMembers, [
      { memberSessionId: 'system-workspace', archivedAt: 120 },
    ])

    const memberRestored = unarchiveFolderMemberInChatState(memberArchived, 'system-workspace')
    assert.equal(memberRestored.folders[0].archivedAt, 110)
    assert.deepEqual(memberRestored.folders[0].archivedMembers, [])

    const folderRestored = unarchiveFolderInChatState(memberRestored, 'folder-1')
    assert.equal(folderRestored.folders[0].archivedAt, null)
    assert.deepEqual(
      toSidebarFolderGroups(folderRestored.sessions, folderRestored.folders)[0].members.map(
        (member) => member.memberSessionId
      ),
      ['system-workspace', 'project-workspace']
    )
  })

  void test('folder archive keeps the pin so the round trip is lossless', () => {
    const state = createTwoWorkspaceState()
    const pinned: ChatState = {
      ...state,
      folders: [{ ...state.folders[0], isPinned: true }],
    }
    const archived = archiveFolderInChatState(pinned, 'folder-1', 110)
    assert.equal(archived.folders[0].isPinned, true)
    assert.equal(unarchiveFolderInChatState(archived, 'folder-1').folders[0].isPinned, true)
  })

  // 上一版降解产物（folder 未归档 + 其余成员散成独立归档）仍是新模型下的合法形状：
  // 读回来不炸、不迁移文件，就落在「对话内的工作区」那一档，逐个恢复即可。
  void test('reads the legacy degraded shape as plain member-level archives', () => {
    const state = createTwoWorkspaceState()
    const folders = restoreFoldersFromRegistry(
      {
        version: 1,
        activeFolderId: 'folder-1',
        updatedAt: 130,
        folders: [
          {
            ...state.folders[0],
            archivedAt: null,
            archivedMembers: [{ memberSessionId: 'project-workspace', archivedAt: 110 }],
          },
        ],
      },
      state.sessions
    )

    assert.equal(folders[0].archivedAt, null)
    const restored = unarchiveFolderMemberInChatState(
      { ...state, folders },
      'project-workspace'
    )
    assert.deepEqual(restored.folders[0].archivedMembers, [])
  })

  void test('turns an all-archived folder into an empty visible folder and reactivates on restore', () => {
    const state = createTwoWorkspaceState()
    const singleMemberState: ChatState = {
      ...state,
      sessions: [state.sessions[0]],
      folders: [
        {
          ...state.folders[0],
          memberSessionIds: ['system-workspace'],
          activeMemberSessionId: 'system-workspace',
        },
      ],
    }
    const archived = archiveFolderMemberInChatState(singleMemberState, 'system-workspace', 100)
    assert.equal(archived.folders[0].activeMemberSessionId, '')
    assert.deepEqual(toSidebarFolderGroups(archived.sessions, archived.folders)[0].members, [])

    const restored = unarchiveFolderMemberInChatState(archived, 'system-workspace')
    assert.equal(restored.folders[0].activeMemberSessionId, 'system-workspace')
  })

  void test('permanently deletes only the archived workspace and keeps the folder', () => {
    const archived = archiveFolderMemberInChatState(
      createTwoWorkspaceState(),
      'system-workspace',
      100
    )
    const deleted = deleteFolderMemberFromChatState(archived, 'system-workspace')

    assert.deepEqual(
      deleted.sessions.map((session) => session.id),
      ['project-workspace']
    )
    assert.deepEqual(deleted.folders[0].memberSessionIds, ['project-workspace'])
    assert.deepEqual(deleted.folders[0].archivedMembers, [])
  })

  void test('retires the folder when its final workspace is permanently deleted', () => {
    const state = createTwoWorkspaceState()
    const singleMemberState: ChatState = {
      ...state,
      sessions: [state.sessions[0]],
      folders: [
        {
          ...state.folders[0],
          memberSessionIds: ['system-workspace'],
          activeMemberSessionId: 'system-workspace',
        },
      ],
    }
    const archived = archiveFolderMemberInChatState(singleMemberState, 'system-workspace', 100)
    const deleted = deleteFolderMemberFromChatState(archived, 'system-workspace')

    assert.deepEqual(deleted.folders, [])
    assert.deepEqual(deleted.sessions, [])
    assert.equal(deleted.activeFolderId, '')
  })

  void test('does not persist or restore empty folder drafts', () => {
    const state = createTwoWorkspaceState()
    const emptyFolder = {
      ...state.folders[0],
      id: 'empty-folder',
      memberSessionIds: [],
      activeMemberSessionId: '',
    }
    const withDraft: ChatState = {
      ...state,
      folders: [emptyFolder, ...state.folders],
      activeFolderId: emptyFolder.id,
    }

    const serialized = serializeFolderRegistry(withDraft)
    assert.deepEqual(
      serialized.folders.map((folder) => folder.id),
      ['folder-1']
    )
    assert.equal(serialized.activeFolderId, '')
    assert.deepEqual(
      restoreFoldersFromRegistry(
        {
          ...serialized,
          folders: [emptyFolder, ...serialized.folders],
        },
        state.sessions
      ).map((folder) => folder.id),
      ['folder-1']
    )
  })

  void test('restores old registries and repairs an archived active-member pointer', () => {
    const state = createTwoWorkspaceState()
    const folders = restoreFoldersFromRegistry(
      {
        version: 1,
        activeFolderId: 'folder-1',
        updatedAt: 100,
        folders: [
          {
            ...state.folders[0],
            archivedMembers: [{ memberSessionId: 'system-workspace', archivedAt: 90 }],
          },
        ],
      },
      state.sessions
    )

    assert.equal(folders[0].activeMemberSessionId, 'project-workspace')
    assert.deepEqual(folders[0].archivedMembers, [
      { memberSessionId: 'system-workspace', archivedAt: 90 },
    ])
  })
})
