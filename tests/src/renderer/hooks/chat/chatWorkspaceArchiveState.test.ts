import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import { toSidebarFolderGroups } from '../../../../../src/renderer/src/hooks/chat/runtime/hooks/useChat/chatSessionListItems.pure'
import type { ChatState } from '../../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  archiveFolderInChatState,
  archiveFolderMemberInChatState,
  deleteFolderMemberFromChatState,
  unarchiveFolderInChatState,
  unarchiveFolderMemberInChatState,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatFolderState'
import { serializeFolderRegistry } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionDiskIO'
import {
  createFolder,
  createSession,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import { restoreFoldersFromRegistry } from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'

function createTwoWorkspaceState(): ChatState {
  const system = createSession({
    id: 'system-workspace',
    personId: '1a58f3bd-e811-4cb3-b3da-d922f401d402',
    folderId: 'folder-1',
    space: WorkspaceSpaceKind.System,
    title: 'System',
    createdAt: 10,
  })
  const project = createSession({
    id: 'project-workspace',
    personId: '1a58f3bd-e811-4cb3-b3da-d922f401d402',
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
    activeSessionId: 'system-workspace',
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
    const memberArchived = archiveFolderMemberInChatState(folderArchived, 'system-workspace', 120)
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

  void test('reads member-level archives independently from the folder archive state', () => {
    const state = createTwoWorkspaceState()
    const folders = restoreFoldersFromRegistry(
      {
        version: 2,
        activeSessionId: 'system-workspace',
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
    const restored = unarchiveFolderMemberInChatState({ ...state, folders }, 'project-workspace')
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

  void test('keeps an empty folder when its final work session is permanently deleted', () => {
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

    assert.equal(deleted.folders.length, 1)
    assert.equal(deleted.folders[0].id, 'folder-1')
    assert.deepEqual(deleted.folders[0].memberSessionIds, [])
    assert.deepEqual(deleted.folders[0].archivedMembers, [])
    assert.equal(deleted.folders[0].activeMemberSessionId, '')
    assert.deepEqual(deleted.sessions, [])
    assert.equal(deleted.activeSessionId, null)
  })

  void test('persists and restores an empty folder independently of work sessions', () => {
    const state = createTwoWorkspaceState()
    const emptyFolder = {
      ...state.folders[0],
      id: 'empty-folder',
      memberSessionIds: [],
      activeMemberSessionId: '',
    }
    const withEmptyFolder: ChatState = {
      ...state,
      folders: [emptyFolder, ...state.folders],
      activeSessionId: state.activeSessionId,
    }

    const serialized = serializeFolderRegistry(withEmptyFolder)
    assert.deepEqual(
      serialized.folders.map((folder) => folder.id),
      ['empty-folder', 'folder-1']
    )
    assert.equal(serialized.activeSessionId, state.activeSessionId)
    const restored = restoreFoldersFromRegistry(serialized, state.sessions)
    assert.deepEqual(
      restored.map((folder) => folder.id),
      ['empty-folder', 'folder-1']
    )
    assert.deepEqual(restored[0].memberSessionIds, [])
    assert.equal(restored[0].activeMemberSessionId, '')
  })

  void test('restores only registered members and repairs an archived active-member pointer', () => {
    const state = createTwoWorkspaceState()
    const sessions = [
      ...state.sessions,
      createSession({
        id: 'unregistered-member',
        personId: '1a58f3bd-e811-4cb3-b3da-d922f401d402',
        folderId: 'folder-1',
      }),
      createSession({
        id: 'orphaned-member',
        personId: '1a58f3bd-e811-4cb3-b3da-d922f401d402',
        folderId: 'unregistered-folder',
      }),
    ]
    const folders = restoreFoldersFromRegistry(
      {
        version: 2,
        activeSessionId: 'system-workspace',
        updatedAt: 100,
        folders: [
          {
            ...state.folders[0],
            archivedMembers: [{ memberSessionId: 'system-workspace', archivedAt: 90 }],
          },
        ],
      },
      sessions
    )

    assert.deepEqual(
      folders.map((folder) => folder.id),
      ['folder-1']
    )
    assert.deepEqual(folders[0].memberSessionIds, ['system-workspace', 'project-workspace'])
    assert.equal(folders[0].activeMemberSessionId, 'project-workspace')
    assert.deepEqual(folders[0].archivedMembers, [
      { memberSessionId: 'system-workspace', archivedAt: 90 },
    ])
    assert.deepEqual(restoreFoldersFromRegistry(null, sessions), [])
  })
})
