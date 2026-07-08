import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'bun:test'

const repoRoot = join(import.meta.dir, '../..')

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

test('scheduled task proposal keeps the editable card mounted and disables it after create', () => {
  const source = readRepoFile(
    'src/renderer/src/components/chat/conversation/tools/ScheduledTaskProposalCard.tsx'
  )

  assert.doesNotMatch(source, /if \(created\) return/u)
  assert.match(source, /onConsumed\?: \(proposalId: string\) => void/u)
  assert.match(source, /onConsumed\?\.\(proposal\.id\)/u)
  assert.match(source, /const interactionDisabled = submitting \|\| created/u)
  assert.match(source, /tone=\{created \? 'success' : 'info'\}/u)
  assert.match(source, /disabled=\{interactionDisabled\}/u)
  assert.match(source, /disabled=\{!canSubmit \|\| created\}/u)
})
