import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createFreshFolder } from '@/hooks/chat/state/session/chatSessionFactories'
import {
  getSelectedChatFolder,
  getSelectedChatSession,
} from '@/hooks/chat/state/session/chatSessionSelection.pure'

function fixture() {
  const selected = createFreshFolder()
  const other = createFreshFolder()
  return {
    selected,
    other,
    state: {
      folders: [selected.folder, other.folder],
      sessions: [other.session, selected.session],
      activeFolderId: selected.folder.id,
    },
  }
}

void test('selection follows the explicit folder and preserves empty, missing and archived selections', () => {
  const { state, selected } = fixture()
  assert.strictEqual(getSelectedChatFolder(state), selected.folder)
  assert.strictEqual(getSelectedChatSession(state), selected.session)
  for (const activeFolderId of ['', 'missing']) {
    assert.equal(getSelectedChatFolder({ ...state, activeFolderId }), null)
    assert.equal(getSelectedChatSession({ ...state, activeFolderId }), null)
  }
  const archived = {
    ...state,
    folders: state.folders.map((folder) => ({ ...folder, archivedAt: 1 })),
  }
  assert.equal(getSelectedChatFolder(archived), null)
  assert.equal(getSelectedChatSession(archived), null)
})

void test('member recovery stays inside the selected folder and excludes archived members', () => {
  const { state, selected, other } = fixture()
  const visible = { ...createFreshFolder().session, folderId: selected.folder.id }
  const folder = {
    ...selected.folder,
    memberSessionIds: [selected.session.id, visible.id],
    archivedMembers: [{ memberSessionId: selected.session.id, archivedAt: 1 }],
  }
  const recovered = {
    ...state,
    folders: [folder, other.folder],
    sessions: [...state.sessions, visible],
  }
  assert.strictEqual(getSelectedChatSession(recovered), visible)
  assert.equal(getSelectedChatSession({ ...recovered, sessions: state.sessions }), null)
})

void test('inconsistent member references cannot select a session owned by another folder', () => {
  const { state, selected, other } = fixture()
  const foreign = {
    ...selected.folder,
    activeMemberSessionId: other.session.id,
    memberSessionIds: [other.session.id],
  }
  assert.equal(getSelectedChatSession({ ...state, folders: [foreign, other.folder] }), null)
})
