import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  type ConversationRunChanges,
  isConversationRunChanges,
} from '@shared/conversation/ConversationRunChanges'

const changes: ConversationRunChanges = {
  root: '/project',
  capturedAt: 1,
  omittedFiles: 0,
  error: null,
  files: [
    {
      root: '/project',
      path: 'src/main.ts',
      patches: ['patch'],
      status: 'modified',
      additions: 1,
      deletions: 0,
      binary: false,
      patchOmitted: false,
      statsOmitted: false,
    },
  ],
}

void test('run-change validation rejects coerced file statuses without throwing', () => {
  assert.equal(isConversationRunChanges(changes), true)
  for (const status of [['modified'], { toString: null }, null, 1])
    assert.equal(
      isConversationRunChanges({
        ...changes,
        files: [{ ...changes.files[0], status }],
      }),
      false
    )
})
