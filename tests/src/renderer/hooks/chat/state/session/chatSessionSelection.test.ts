import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createFreshFolder, createSession } from '@/hooks/chat/state/session/chatSessionFactories'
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
      activeSessionId: selected.session.id,
    },
  }
}

void test('selection follows the actual session identity and excludes missing or archived selections', () => {
  const { state, selected } = fixture()
  assert.strictEqual(getSelectedChatFolder(state), selected.folder)
  assert.strictEqual(getSelectedChatSession(state), selected.session)
  for (const activeSessionId of [null, 'missing']) {
    assert.equal(getSelectedChatFolder({ ...state, activeSessionId }), null)
    assert.equal(getSelectedChatSession({ ...state, activeSessionId }), null)
  }
  const archived = {
    ...state,
    folders: state.folders.map((folder) => ({ ...folder, archivedAt: 1 })),
  }
  assert.equal(getSelectedChatFolder(archived), null)
  assert.equal(getSelectedChatSession(archived), null)
})

void test('an archived selection never silently selects another folder member', () => {
  const { state, selected, other } = fixture()
  const visible = { ...createFreshFolder().session, folderId: selected.folder.id }
  const folder = {
    ...selected.folder,
    memberSessionIds: [selected.session.id, visible.id],
  }
  const recovered = {
    ...state,
    folders: [folder, other.folder],
    sessions: [
      ...state.sessions.map((session) =>
        session.id === selected.session.id ? { ...session, archivedAt: 1 } : session
      ),
      visible,
    ],
  }
  assert.equal(getSelectedChatSession(recovered), null)
  assert.strictEqual(getSelectedChatSession({ ...recovered, activeSessionId: visible.id }), visible)
  assert.equal(
    getSelectedChatSession({
      ...recovered,
      sessions: recovered.sessions.filter((session) => session.id !== visible.id),
    }),
    null
  )
})

void test('a standalone conversation is selected without creating a folder', () => {
  const session = createSession()
  const state = { folders: [], sessions: [session], activeSessionId: session.id }
  assert.strictEqual(getSelectedChatSession(state), session)
  assert.equal(getSelectedChatFolder(state), null)
  assert.equal(
    getSelectedChatSession({ ...state, sessions: [{ ...session, archivedAt: 1 }] }),
    null
  )
})

void test('inconsistent member references cannot select a session owned by another folder', () => {
  const { state, selected, other } = fixture()
  const foreign = {
    ...selected.folder,
    memberSessionIds: [other.session.id],
  }
  assert.equal(getSelectedChatSession({ ...state, folders: [foreign, other.folder] }), null)
})

void test('damaged sessions open only when readable text survived', () => {
  const session = { ...createSession(), corrupted: true as const }
  const state = { folders: [], sessions: [session], activeSessionId: session.id }
  assert.equal(getSelectedChatSession(state), null)
  const readable = {
    ...session,
    messages: [
      {
        id: 'text',
        timestamp: 1,
        role: 'user' as const,
        blocks: [{ type: 'text' as const, text: 'saved' }],
      },
    ],
  }
  assert.strictEqual(getSelectedChatSession({ ...state, sessions: [readable] }), readable)
})
