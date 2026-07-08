import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from 'bun:test'

const repoRoot = join(import.meta.dir, '../..')

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

test('completed chat runs request CodeGraph sync only when a graph already exists', () => {
  const source = readRepoFile('src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming.ts')

  expect(source).toContain('startWorkbenchProjectAiIndex')
  expect(source).toContain('syncOnlyIfIndexed: true')
  expect(source).toContain('workspaceCheckpointDiff.captureCompletedRunWorkspaceDiff')
})
