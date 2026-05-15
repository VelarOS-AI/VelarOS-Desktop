import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { GitParser } from '../../../main/workspace/storage/git/Parser'

test('GitParser parses short rename entries into original and target paths', () => {
  const parser = new GitParser()
  const status = parser.createStatusResult(
    [
      '## main',
      'RM src/renderer/OldPanel.tsx -> src/renderer/NewPanel.tsx',
      ' M docs/path -> label.md',
    ].join('\n')
  )

  assert.deepEqual(status.entries[0], {
    indexStatus: 'R',
    workTreeStatus: 'M',
    originalPath: 'src/renderer/OldPanel.tsx',
    path: 'src/renderer/NewPanel.tsx',
  })
  assert.deepEqual(status.entries[1], {
    indexStatus: ' ',
    workTreeStatus: 'M',
    path: 'docs/path -> label.md',
  })
})
