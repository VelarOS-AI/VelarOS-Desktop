import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  type ConversationRunChanges,
  ConversationRunChangesLimits as Limits,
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

void test('run-change validation bounds patched files across the whole projection', () => {
  const files = Array.from({ length: Limits.patchFiles }, (_, index) => ({
    ...changes.files[0]!,
    path: `file-${index}.ts`,
  }))
  assert.equal(isConversationRunChanges({ ...changes, files }), true)
  assert.equal(
    isConversationRunChanges({ ...changes, files: [...files, { ...files[0]!, path: 'extra.ts' }] }),
    false
  )
  assert.equal(
    isConversationRunChanges({
      ...changes,
      files: [...files, { ...files[0]!, path: 'counts-only.ts', patches: [], patchOmitted: true }],
    }),
    true
  )
})

void test('run-change validation applies cumulative line and character limits per file', () => {
  const file = changes.files[0]!
  assert.equal(
    isConversationRunChanges({
      ...changes,
      files: [{ ...file, additions: Limits.patchLinesPerFile }],
    }),
    true
  )
  assert.equal(
    isConversationRunChanges({
      ...changes,
      files: [{ ...file, additions: Limits.patchLinesPerFile + 1 }],
    }),
    false
  )
  assert.equal(
    isConversationRunChanges({
      ...changes,
      files: [
        { ...file, additions: Limits.patchLinesPerFile + 1, patches: [], patchOmitted: true },
      ],
    }),
    true
  )
  const half = 'x'.repeat(Limits.patchCharsPerFile / 2)
  assert.equal(
    isConversationRunChanges({ ...changes, files: [{ ...file, patches: [half, half] }] }),
    true
  )
  assert.equal(
    isConversationRunChanges({ ...changes, files: [{ ...file, patches: [half, `${half}x`] }] }),
    false
  )
})

void test('patchFiles limits files rather than the number of successive patches on one file', () => {
  assert.equal(
    isConversationRunChanges({
      ...changes,
      files: [
        {
          ...changes.files[0]!,
          additions: Limits.patchFiles + 1,
          patches: Array.from({ length: Limits.patchFiles + 1 }, () => 'patch'),
        },
      ],
    }),
    true
  )
  assert.equal(
    isConversationRunChanges({ ...changes, files: [{ ...changes.files[0]!, patches: [''] }] }),
    false
  )
})
