import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  ConversationRunChangesLimits as Limits,
  type ConversationRunFileChange,
  isConversationRunChanges,
} from '@shared/conversation/ConversationRunChanges'

const file: ConversationRunFileChange = {
  root: '/project',
  path: 'a.ts',
  patches: ['patch'],
  status: 'modified',
  additions: 1,
  deletions: 0,
  binary: false,
  patchOmitted: false,
  statsOmitted: false,
}
function changes(files: unknown[]): unknown {
  return {
    capturedAt: 1,
    projects: [
      {
        root: '/project',
        files,
        omittedFiles: 0,
        error: null,
      },
    ],
  }
}

void test('按项目校验提交补丁，拒绝旧格式', () => {
  assert.equal(isConversationRunChanges(changes([file])), true)
  assert.equal(
    isConversationRunChanges({
      root: '/project',
      capturedAt: 1,
      files: [file],
      omittedFiles: 0,
      error: null,
    }),
    false
  )
  for (const status of [['modified'], { toString: null }, null, 1])
    assert.equal(isConversationRunChanges(changes([{ ...file, status }])), false)
  assert.equal(isConversationRunChanges(changes([{ ...file, root: '/elsewhere' }])), false)
  assert.equal(
    isConversationRunChanges({
      capturedAt: 1,
      projects: [{ root: file.root, observed: { files: [file] }, controlled: { files: [] } }],
    }),
    false
  )
})

void test('补丁有累计上限，超限仍可保留文件身份', () => {
  const files = Array.from({ length: Limits.patchFiles }, (_, index) => ({
    ...file,
    path: `${index}.ts`,
  }))
  assert.equal(isConversationRunChanges(changes(files)), true)
  assert.equal(isConversationRunChanges(changes([...files, file])), false)
  assert.equal(
    isConversationRunChanges(changes([...files, { ...file, patches: [], patchOmitted: true }])),
    true
  )
  assert.equal(
    isConversationRunChanges(changes([{ ...file, additions: Limits.patchLinesPerFile + 1 }])),
    false
  )
  assert.equal(
    isConversationRunChanges(
      changes([
        { ...file, additions: Limits.patchLinesPerFile + 1, patches: [], patchOmitted: true },
      ])
    ),
    true
  )
  const half = 'x'.repeat(Limits.patchCharsPerFile / 2)
  assert.equal(isConversationRunChanges(changes([{ ...file, patches: [half, half] }])), true)
  assert.equal(isConversationRunChanges(changes([{ ...file, patches: [half, `${half}x`] }])), false)
  assert.equal(isConversationRunChanges(changes([{ ...file, patches: [''] }])), false)
})
