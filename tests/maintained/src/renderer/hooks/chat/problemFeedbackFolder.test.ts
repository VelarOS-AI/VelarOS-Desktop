import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  createEmptyFolderInChatState,
  createInitialState,
} from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionState'

void test('a dedicated feedback folder keeps its explicit sidebar title', () => {
  const result = createEmptyFolderInChatState(createInitialState(), {
    title: '问题反馈',
  })

  assert.equal(result.folder.title, '问题反馈')
  assert.equal(result.folder.titleManuallyEdited, true)
  assert.equal(result.state.activeFolderId, result.folder.id)
})
