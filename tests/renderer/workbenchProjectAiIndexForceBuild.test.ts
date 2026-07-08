import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from 'bun:test'

const repoRoot = join(import.meta.dir, '../..')

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

test('project AI index details dialog rebuild action forces CodeGraph when rebuilding a skipped graph', () => {
  const source = readRepoFile(
    'src/renderer/src/features/workbench/StandaloneWorkbenchPagePresentation.tsx'
  )
  const dialogStart = source.indexOf('<ProjectAiIndexDetailsDialog')
  const dialogEnd = source.indexOf('<CodeGraphDialog', dialogStart)

  expect(dialogStart).toBeGreaterThanOrEqual(0)
  expect(dialogEnd).toBeGreaterThan(dialogStart)

  const dialogBlock = source.slice(dialogStart, dialogEnd)
  expect(dialogBlock).toContain('onStartProjectAiIndex={() => void workbench.startProjectAiIndex(true, true)}')
})
