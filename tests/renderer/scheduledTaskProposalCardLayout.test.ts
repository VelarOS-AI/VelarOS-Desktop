import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'bun:test'

const repoRoot = join(import.meta.dir, '../..')

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

test('scheduled task proposal card uses a full-width content layout below the header row', () => {
  const source = readRepoFile(
    'src/renderer/src/components/chat/conversation/tools/ScheduledTaskProposalCard.tsx'
  )
  const css = readRepoFile('src/renderer/src/styles/features/tasks/TasksPage.module.css')

  assert.match(source, /className=\{cx\('scheduledTaskProposalCard'\)\}/u)
  assert.match(source, /bodyClassName=\{cx\('scheduledTaskProposalCardBody'\)\}/u)
  assert.match(css, /\.scheduledTaskProposalCard:global\(\.velar-action-card\)/u)
  assert.match(css, /\.scheduledTaskProposalCardBody :global\(\.velar-action-card-content\)/u)
  assert.match(css, /grid-column:\s*1\s*\/\s*-1;/u)
})
