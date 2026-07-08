import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'bun:test'

const repoRoot = join(import.meta.dir, '../..')

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

test('scheduled task composer prompt keeps transparent background on hover and focus', () => {
  const css = readRepoFile('src/renderer/src/styles/features/tasks/TasksPage.module.css')

  assert.match(css, /\.scheduledTaskComposerPrompt:global\(\.velar-textarea:hover\)/u)
  assert.match(css, /\.scheduledTaskComposerPrompt:global\(\.velar-textarea:focus-visible\)/u)
  assert.match(css, /background:\s*transparent;/u)
})
