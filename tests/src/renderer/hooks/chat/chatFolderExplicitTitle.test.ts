import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  createEmptyFolderInChatState,
  createInitialState,
} from '../../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'

void test('a folder created with an explicit title keeps it in the sidebar', () => {
  const result = createEmptyFolderInChatState(createInitialState(), {
    title: '周报整理',
  })

  assert.equal(result.folder.title, '周报整理')
  assert.equal(result.folder.titleManuallyEdited, true)
  assert.equal(result.state.activeFolderId, result.folder.id)
})
